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
/**
 * Read-modify-write with an optimistic version check, so two saves arriving together
 * never overwrite each other: on a clash the change is re-applied to the fresh copy.
 */
export async function mutate<T>(fn: (s: Any) => T): Promise<{ s: Any; out: T }> {
  const sb = await db();
  for (let i = 0; i < 8; i++) {
    const { data } = await sb.from("site_state").select("data,updated_at").eq("id", ROW).maybeSingle();
    if (!data) throw new Error("no state");
    const s = data.data as Any;
    for (const u of (s["users"] as Any[]) ?? []) if (u["u"] === "bqt") u["role"] = "super";
    const out = fn(s);
    const { data: done, error } = await sb.from("site_state")
      .update({ data: s, updated_at: new Date().toISOString() })
      .eq("id", ROW).eq("updated_at", data.updated_at).select("id");
    if (error) throw new Error(error.message);
    if (done && done.length) return { s, out };
    await new Promise((r) => setTimeout(r, 30 + Math.random() * 120));
  }
  throw new Conflict("Máy chủ đang bận, hãy thử lại");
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


// What a caller may see: never password hashes, others' notifications, or the admin log for players.
export function sanitize(s: Any, me: Any | null) {
  const out: Any = { ...s };
  out["users"] = (s["users"] as Any[]).map((u) => {
    const { salt, h, notifs, ...rest } = u;
    return me && me["u"] === u["u"] ? { ...rest, notifs } : rest;
  });
  // Only the top admin ("key tổng") may read the edit history.
  if (me?.["role"] !== "super") out["audit"] = [];
  return out;
}

function mergeNotifs(server: Any[] = [], client: Any[] = [], self: boolean) {
  const byId = new Map(server.map((n) => [n["id"], { ...n }]));
  const out: Any[] = [];
  for (const n of client) {
    const e = byId.get(n["id"]);
    if (e) { if (self) e["r"] = n["r"]; out.push(e); byId.delete(n["id"]); } else out.push(n);
  }
  return [...out, ...byId.values()].slice(0, 50);
}

export class Conflict extends Error {}
export class Forbidden extends Error {}

export const PERMS = ["duyet", "lop", "cv", "diem", "tb", "nguoi", "nd"] as const;
const PERM_LABEL: Record<string, string> = {
  duyet: "Duyệt OC", lop: "Lớp và sĩ số", cv: "Chức vụ lớp", diem: "Điểm và BXH",
  tb: "Thông báo", nguoi: "Khóa / mở khóa người chơi", nd: "Nội dung web, ảnh, liên kết", S: "Quản trị tối cao",
};
// Which permission each top-level part of the shared data needs.
const KEY_PERM: Record<string, string> = {
  notices: "tb", edits: "nd", imgs: "nd", links: "nd", dates: "nd", pub: "nd", plog: "diem", prev: "diem",
};
const OC_STATUS_ACT: Record<string, string> = { approved: "Duyệt OC", rejected: "Từ chối OC", pending: "Thu hồi OC" };

export type Diff = {
  keys?: Record<string, unknown>;
  ocs?: { up?: Any[]; del?: string[] };
  classes?: { up?: Any[]; del?: string[] };
  users?: { up?: Any[]; del?: string[] };
};

const eq = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const short = (v: unknown) => String(v ?? "").slice(0, 300);

/** Applies a client's changes to the server state, allowing only what the caller's role and permissions cover. */
export function applyDiff(S: Any, D: Diff, U: Any): Any {
  const sup = U["role"] === "super";
  const adm = sup || U["role"] === "admin";
  const perms: string[] = sup ? [...PERMS] : adm ? (Array.isArray(U["perms"]) ? U["perms"] : [...PERMS]) : [];
  const has = (p: string) => (p === "S" ? sup : perms.includes(p));
  const denied = new Set<string>();
  const need = (p: string) => { if (has(p)) return true; denied.add(p); return false; };
  const log: Any[] = [];
  const L = (act: string, d: unknown = "") => { if (adm) log.push({ act, d }); };

  const N: Any = { ...S, ocs: [...(S["ocs"] ?? [])], classes: [...(S["classes"] ?? [])], users: [...(S["users"] ?? [])] };

  // plain sections
  for (const [k, v] of Object.entries(D.keys ?? {})) {
    if (["users", "ocs", "classes", "audit"].includes(k)) continue;
    if (eq(S[k], v)) continue;
    if (!need(KEY_PERM[k] ?? "S")) continue;
    N[k] = v;
    if (k === "edits") {
      const a = (S[k] ?? {}) as Any, b = (v ?? {}) as Any;
      const ch = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((x) => a[x] !== b[x])
        .map((x) => ({ k: x, a: short(a[x] ?? "(nội dung gốc)"), b: short(b[x] ?? "(nội dung gốc)") }));
      if (ch.length) L("Sửa nội dung trang", { n: ch.length, ch: ch.slice(0, 40) });
    } else if (k === "imgs") {
      const a = (S[k] ?? {}) as Any, b = (v ?? {}) as Any;
      const ch = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((x) => a[x] !== b[x]);
      L(Object.keys(b).length ? "Thay ảnh nội dung" : "Khôi phục ảnh gốc", "Ảnh: " + ch.join(", "));
    } else if (k === "notices") {
      const a = (S[k] ?? []) as Any[], b = (v ?? []) as Any[];
      const added = b.filter((x) => !a.some((y) => y["id"] === x["id"]));
      const removed = a.filter((x) => !b.some((y) => y["id"] === x["id"]));
      added.forEach((x) => L("Đăng thông báo", short(x["t"])));
      removed.forEach((x) => L("Xóa thông báo", short(x["t"])));
      if (!added.length && !removed.length) L("Sửa thông báo");
    } else if (k === "links") L("Đổi liên kết trang chủ", JSON.stringify(v));
    else if (k === "dates") L("Lưu nháp khung thời gian", JSON.stringify(v));
    else if (k === "pub") L((v as Any)?.["open"] ? "Công bố khung thời gian" : "Gỡ công bố khung thời gian", JSON.stringify(v));
    else if (!KEY_PERM[k]) L("Thay đổi dữ liệu", k);
  }

  // OCs
  for (const c of D.ocs?.up ?? []) {
    const i = N["ocs"].findIndex((o: Any) => o["id"] === c["id"]);
    const s: Any | undefined = N["ocs"][i];
    if (!s) {
      if (c["owner"] === U["u"]) {
        const clash = N["ocs"].some((o: Any) => o["classId"] === c["classId"] && o["slot"] === c["slot"] && o["status"] !== "rejected");
        if (clash) throw new Conflict("Vị trí này vừa có người chọn, hãy chọn vị trí khác");
        N["ocs"].push({ ...c, owner: U["u"], status: "pending", pts: 0 });
      } else if (need("duyet")) { N["ocs"].push(c); L("Thêm OC", short(c["name"])); }
      continue;
    }
    if (eq(s, c)) continue;
    const own = s["owner"] === U["u"];
    const o: Any = { ...s };
    // content (everything except the managed fields)
    const managed = ["status", "pts", "owner", "classId", "slot", "id"];
    const content = Object.keys({ ...s, ...c }).filter((k) => !managed.includes(k) && !eq(s[k], c[k]));
    // The script (bio) is frozen for its owner once the OC is approved; only content admins can still change it.
    if (own && s["status"] === "approved" && content.includes("bio") && !has("nd"))
      throw new Forbidden("Kịch bản đã được duyệt nên không thể chỉnh sửa nữa.");
    if (content.length && (own || need("nd"))) {
      for (const k of content) o[k] = c[k];
      if (!own) L("Sửa wall OC", short(s["name"]));
    }
    if (!eq(s["status"], c["status"])) {
      if (own && !has("duyet") && ["pending", "rejected"].includes(c["status"])) o["status"] = c["status"];
      else if (need("duyet")) { o["status"] = c["status"]; L(OC_STATUS_ACT[c["status"]] ?? "Đổi trạng thái OC", short(s["name"])); }
    }
    if (!eq(s["pts"], c["pts"]) && need("diem")) { o["pts"] = c["pts"]; L("Cập nhật điểm", `${short(s["name"])}: ${s["pts"] ?? 0} → ${c["pts"] ?? 0}`); }
    if ((!eq(s["classId"], c["classId"]) || !eq(s["slot"], c["slot"]) || !eq(s["owner"], c["owner"])) && need("duyet")) {
      o["classId"] = c["classId"]; o["slot"] = c["slot"]; o["owner"] = c["owner"]; L("Đổi lớp / vị trí OC", short(s["name"]));
    }
    N["ocs"][i] = o;
  }
  for (const id of D.ocs?.del ?? []) {
    const s = N["ocs"].find((o: Any) => o["id"] === id);
    if (!s) continue;
    if (s["owner"] === U["u"] || need("duyet")) {
      N["ocs"] = N["ocs"].filter((o: Any) => o["id"] !== id);
      if (s["owner"] !== U["u"]) L("Xóa OC", short(s["name"]));
    }
  }

  // classes
  for (const c of D.classes?.up ?? []) {
    const i = N["classes"].findIndex((x: Any) => x["id"] === c["id"]);
    const s: Any | undefined = N["classes"][i];
    if (!s) { if (need("lop")) { N["classes"].push(c); L("Thêm lớp", short(c["id"])); } continue; }
    if (eq(s, c)) continue;
    const o: Any = { ...s };
    const rest = Object.keys({ ...s, ...c }).filter((k) => !["off", "pts", "id"].includes(k) && !eq(s[k], c[k]));
    if (rest.length && need("lop")) {
      for (const k of rest) o[k] = c[k];
      L(rest.includes("cap") ? "Đổi sĩ số lớp" : "Sửa lớp", `${s["id"]}: ${rest.map((k) => `${k} ${short(s[k])} → ${short(c[k])}`).join(", ")}`);
    }
    if (!eq(s["off"], c["off"]) && need("cv")) { o["off"] = c["off"]; L("Đổi chức vụ lớp", short(s["id"])); }
    if (!eq(s["pts"], c["pts"]) && need("diem")) { o["pts"] = c["pts"]; L("Cập nhật điểm lớp", `${s["id"]}: ${s["pts"] ?? 0} → ${c["pts"] ?? 0}`); }
    N["classes"][i] = o;
  }
  for (const id of D.classes?.del ?? []) {
    if (!N["classes"].some((x: Any) => x["id"] === id)) continue;
    if (need("lop")) { N["classes"] = N["classes"].filter((x: Any) => x["id"] !== id); L("Xóa lớp", id); }
  }

  // users
  for (const c of D.users?.up ?? []) {
    const i = N["users"].findIndex((x: Any) => x["u"] === c["u"]);
    const s: Any | undefined = N["users"][i];
    if (!s) {
      if (!need("S")) continue;
      if (c["salt"] && c["h"] && /^[a-z0-9_]{3,20}$/.test(String(c["u"]))) {
        N["users"].push({ ...c, role: c["role"] === "admin" ? "admin" : "player", perms: Array.isArray(c["perms"]) ? c["perms"] : [] });
        L("Tạo tài khoản", `${short(c["name"])} (${c["u"]}) · ${c["role"] === "admin" ? "quản trị viên" : "người chơi"}`);
      }
      continue;
    }
    const self = s["u"] === U["u"];
    const o: Any = { ...s, notifs: mergeNotifs(s["notifs"], c["notifs"], self) };
    if (self && typeof c["name"] === "string" && c["name"] !== s["name"]) o["name"] = c["name"].slice(0, 60);
    if (!eq(!!s["locked"], !!c["locked"]) && s["role"] !== "super" && !self) {
      if (s["role"] === "player" ? need("nguoi") : need("S")) {
        o["locked"] = !!c["locked"]; L(c["locked"] ? "Khóa tài khoản" : "Mở khóa tài khoản", `${short(s["name"])} (${s["u"]})`);
      }
    }
    if (!eq(s["role"], c["role"]) && s["role"] !== "super" && ["admin", "player"].includes(c["role"]) && need("S")) {
      o["role"] = c["role"]; L("Đổi vai trò tài khoản", `${short(s["name"])} (${s["u"]}): ${s["role"]} → ${c["role"]}`);
      if (c["role"] === "admin" && !Array.isArray(c["perms"])) o["perms"] = [];
    }
    if (!eq(s["perms"], c["perms"]) && s["role"] !== "super" && need("S")) {
      const before: string[] = Array.isArray(s["perms"]) ? s["perms"] : [...PERMS];
      const after: string[] = Array.isArray(c["perms"]) ? c["perms"].filter((x: string) => (PERMS as readonly string[]).includes(x)) : [...PERMS];
      o["perms"] = after;
      after.filter((x) => !before.includes(x)).forEach((x) => L("Cấp quyền: " + PERM_LABEL[x], `${short(s["name"])} (${s["u"]})`));
      before.filter((x) => !after.includes(x)).forEach((x) => L("Thu hồi quyền: " + PERM_LABEL[x], `${short(s["name"])} (${s["u"]})`));
    }
    N["users"][i] = o;
  }
  for (const u of D.users?.del ?? []) {
    const s = N["users"].find((x: Any) => x["u"] === u);
    if (!s || s["role"] === "super" || u === U["u"]) continue;
    if (need("S")) { N["users"] = N["users"].filter((x: Any) => x["u"] !== u); L("Xóa tài khoản", `${short(s["name"])} (${u})`); }
  }

  if (denied.size) {
    throw new Forbidden("Bạn không có quyền: " + [...denied].map((p) => PERM_LABEL[p] ?? p).join(", ") + ". Thay đổi chưa được lưu.");
  }
  addAudit(N, U, log);
  return N;
}

/** History of admin edits, written only by the server so nobody can skip or fake an entry. */
export function addAudit(N: Any, U: Any, entries: Any[]) {
  if (!entries.length) return;
  const t = new Date().toISOString();
  const rows = entries.map((e) => ({ id: rnd().slice(0, 8), t, u: U["u"], n: U["name"], act: e["act"], d: e["d"] ?? "" }));
  N["audit"] = [...rows.reverse(), ...((N["audit"] as Any[]) ?? [])].slice(0, 600);
}

export { writeState };
