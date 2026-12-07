// Shared school-site state: one JSON document, guarded per caller role.
type Any = Record<string, any>;
const ROW = 1;

export async function sha(salt: string, p: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("nt|" + salt + "|" + p));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const rnd = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
export async function loadState(): Promise<Any | null> {
  const { data } = await (await db()).from("site_state").select("data").eq("id", ROW).maybeSingle();
  const s = (data?.data as Any) ?? null;
  // The founding "bqt" account is always the top admin (the page treats it so too).
  for (const u of (s?.["users"] as Any[]) ?? []) if (u["u"] === "bqt") u["role"] = "super";
  return s;
}
async function writeState(s: Any) {
  const { error } = await (await db()).from("site_state").upsert({ id: ROW, data: s, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

export async function sessionUser(token: string | undefined, s: Any | null) {
  if (!token || !s) return null;
  const { data } = await (await db()).from("site_sessions").select("username,expires_at").eq("token", token).maybeSingle();
  if (!data || new Date(data.expires_at) < new Date()) return null;
  const u = (s["users"] as Any[]).find((x) => x["u"] === data.username);
  return u && !u["locked"] ? u : null;
}
export async function newSession(username: string) {
  const token = rnd();
  await (await db()).from("site_sessions").insert({ token, username, expires_at: new Date(Date.now() + 30 * 864e5).toISOString() });
  return token;
}
export async function endSession(token?: string) {
  if (token) await (await db()).from("site_sessions").delete().eq("token", token);
}

const isAdm = (u: Any | null) => !!u && ["admin", "super"].includes(u["role"]);

// What a caller may see: never password hashes, others' notifications, or the admin log for players.
export function sanitize(s: Any, me: Any | null) {
  const out: Any = { ...s };
  out["users"] = (s["users"] as Any[]).map((u) => {
    const { salt, h, notifs, ...rest } = u;
    return me && me["u"] === u["u"] ? { ...rest, notifs } : rest;
  });
  if (!isAdm(me)) out["audit"] = [];
  return out;
}

function mergeNotifs(server: Any[] = [], client: Any[] = [], self: boolean) {
  const byId = new Map(server.map((n) => [n["id"], { ...n }]));
  for (const n of client) {
    const e = byId.get(n["id"]);
    if (e) { if (self) e["r"] = n["r"]; } else byId.set(n["id"], n);
  }
  return [...byId.values()].sort((a, b) => (client.findIndex((x) => x["id"] === a["id"]) + 1 || 999) - (client.findIndex((x) => x["id"] === b["id"]) + 1 || 999)).slice(0, 50);
}

export class Conflict extends Error {}

export function merge(S: Any, C: Any, U: Any, base: string[]): Any {
  const sup = U["role"] === "super", adm = isAdm(U);
  // users
  const cu = new Map((C["users"] as Any[] ?? []).map((x) => [x["u"], x]));
  const users: Any[] = [];
  for (const s of S["users"] as Any[]) {
    const c = cu.get(s["u"]);
    if (!c) { if (!(sup && s["role"] !== "super")) users.push(s); continue; }
    const o = { ...s };
    const self = s["u"] === U["u"];
    o["notifs"] = mergeNotifs(s["notifs"], c["notifs"], self);
    if (self && typeof c["name"] === "string") o["name"] = c["name"].slice(0, 60);
    if (s["role"] !== "super" && (sup || (adm && s["role"] === "player"))) {
      o["locked"] = c["locked"];
      if (typeof c["name"] === "string") o["name"] = c["name"].slice(0, 60);
    }
    if (sup && s["role"] !== "super") {
      if (["admin", "player"].includes(c["role"])) o["role"] = c["role"];
      o["perms"] = c["perms"];
    }
    users.push(o);
  }
  for (const [k, c] of cu) {
    if (users.some((x) => x["u"] === k) || S["users"].some((x: Any) => x["u"] === k)) continue;
    if (adm && c["salt"] && c["h"] && /^[a-z0-9_]{3,20}$/.test(k)) {
      users.push({ ...c, role: sup && c["role"] === "admin" ? "admin" : "player" });
    }
  }

  if (adm) {
    const cids = new Set((C["ocs"] as Any[]).map((o) => o["id"]));
    const keep = (S["ocs"] as Any[]).filter((o) => !cids.has(o["id"]) && !base.includes(o["id"]));
    return { ...S, ...C, audit: C["audit"] ?? S["audit"], users, ocs: [...C["ocs"], ...keep] };
  }

  // player: only their own OCs change
  const mine = new Map((C["ocs"] as Any[]).filter((o) => o["owner"] === U["u"]).map((o) => [o["id"], o]));
  const ocs: Any[] = [];
  for (const s of S["ocs"] as Any[]) {
    if (s["owner"] !== U["u"]) { ocs.push(s); continue; }
    const c = mine.get(s["id"]);
    mine.delete(s["id"]);
    if (!c) continue;
    const st = c["status"] === s["status"] || ["pending", "rejected"].includes(c["status"]) ? c["status"] : s["status"];
    ocs.push({ ...c, owner: s["owner"], status: st, pts: s["pts"], classId: s["classId"], slot: s["slot"] });
  }
  for (const c of mine.values()) {
    if ((S["ocs"] as Any[]).some((o) => o["id"] === c["id"])) continue;
    const clash = ocs.some((o) => o["classId"] === c["classId"] && o["slot"] === c["slot"] && o["status"] !== "rejected");
    if (clash) throw new Conflict("Vị trí này vừa có người chọn, hãy chọn vị trí khác");
    ocs.push({ ...c, owner: U["u"], status: "pending", pts: 0 });
  }
  return { ...S, users, ocs };
}

export { writeState };
