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
  const staff = ["admin", "super"].includes(me?.["role"]);
  const mine = (u: unknown) => !!me && u === me["u"];
  // Password data never leaves the server. Only admins read the account list; everyone else gets their own row.
  out["users"] = ((s["users"] ?? []) as Any[]).filter((u) => staff || mine(u["u"])).map((u) => {
    const { salt, h, notifs, ...rest } = u;
    return mine(u["u"]) ? { ...rest, notifs } : rest;
  });
  // Only the top admin ("key tổng") may read the edit history.
  if (me?.["role"] !== "super") out["audit"] = [];
  // Probabilities come from the server's draw rules, never from shared/client state.
  delete out["luckOdds"];
  delete out["pointBatches"];
  if (staff) out["luckOdds"] = Object.fromEntries(LUCK.map((x) => [x.k, x.c]));
  if (staff) return out;
  // Temple draws: admins read every transaction, a player only their own, guests none.
  out["cm"] = ((s["cm"] ?? []) as Any[]).filter((x) => mine(x["u"]));
  // Other people's OCs: no login name, contact link or review notes; a waiting application only holds its slot;
  // a rejected one is not sent at all.
  out["ocs"] = ((s["ocs"] ?? []) as Any[]).flatMap((o) => {
    if (mine(o["owner"])) return [o];
    if (o["status"] === "approved") {
      const { owner, note, rulesAt, cm, fbLink, fbName, ...rest } = o;
      return [rest];
    }
    if (o["status"] !== "pending") return [];
    return [Object.fromEntries(PENDING_PUBLIC.filter((k) => k in o).map((k) => [k, o[k]]))];
  });
  // Login names of admins and of other players stay out of the score log and the quest board.
  if (s["pub"]) { const { by, ...pub } = s["pub"] as Any; out["pub"] = pub; }
  out["plog"] = ((s["plog"] ?? []) as Any[]).map(({ by, batch, ...g }) => g);
  out["nv"] = ((s["nv"] ?? []) as Any[]).map(({ by, ...m }) => ({
    ...m,
    tk: ((m["tk"] ?? []) as Any[]).map((x) => { if (mine(x["u"])) return x; const { u, ...r } = x; return r; }),
  }));
  return out;
}
const PENDING_PUBLIC = ["id", "name", "classId", "slot", "status", "mon", "role"];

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

export const PERMS = ["duyet", "lop", "cv", "diem", "tb", "nguoi", "nd", "nv"] as const;
const PERM_LABEL: Record<string, string> = {
  duyet: "Duyệt OC", lop: "Lớp và sĩ số", cv: "Chức vụ lớp", diem: "Điểm và BXH",
  tb: "Thông báo", nguoi: "Khóa / mở khóa người chơi", nd: "Nội dung web, ảnh, liên kết", nv: "Nhiệm vụ", S: "Quản trị tối cao",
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

/**
 * An OC that is gone or no longer approved must not keep a class office or an unfinished quest claim.
 * Runs on the server after deletions and status changes so no caller needs extra permissions for the clean-up.
 */
function tidy(N: Any) {
  const ocs = (N["ocs"] ?? []) as Any[];
  const all = new Set(ocs.map((o) => o["id"]));
  const live = new Set(ocs.filter((o) => o["status"] === "approved").map((o) => o["id"]));
  N["classes"] = ((N["classes"] ?? []) as Any[]).map((c) => {
    const off = c["off"] as Any | undefined;
    if (!off) return c;
    const keep = Object.fromEntries(Object.entries(off).map(([k, id]) => [k, id && !live.has(id) ? "" : id]));
    return eq(off, keep) ? c : { ...c, off: keep };
  });
  if (Array.isArray(N["nv"]))
    N["nv"] = (N["nv"] as Any[]).map((m) => {
      const tk = (m["tk"] ?? []) as Any[];
      const keep = tk.filter((x) => all.has(x["oc"]) && (x["st"] !== "doing" || live.has(x["oc"])));
      return keep.length === tk.length ? m : { ...m, tk: keep };
    });
}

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
  let dirty = false; // an OC was removed or lost its approval: offices and quest claims need a clean-up
  const goneUsers: string[] = (D.users?.del ?? []).filter((u) => u !== U["u"]);

  const N: Any = { ...S, ocs: [...(S["ocs"] ?? [])], classes: [...(S["classes"] ?? [])], users: [...(S["users"] ?? [])] };

  // plain sections
  for (const [k, v] of Object.entries(D.keys ?? {})) {
    if (["users", "ocs", "classes", "audit", "nv", "cm", "luckOdds", "pointBatches"].includes(k)) continue; // quests and temple draws change only through their own actions
    if (eq(S[k], v)) continue;
    if (k === "staffRoles") {
      if (!adm) throw new Forbidden("Chỉ quản trị viên được thêm chức vụ nhân sự.");
      if (!v || typeof v !== "object" || Array.isArray(v)) throw new Conflict("Danh sách chức vụ không hợp lệ.");
      const roles: Any = { ...(S[k] ?? {}) };
      for (const [id, raw] of Object.entries(v)) {
        if (roles[id]) {
          if (!eq(roles[id], raw)) throw new Conflict("Không thể thay đổi chức vụ đã mở.");
          continue;
        }
        const r = raw as Any | null;
        if (!/^custom_[a-f0-9]{24}$/.test(id) || !r || typeof r !== "object" ||
            typeof r["name"] !== "string" || !r["name"].trim() || r["name"].length > 80 ||
            typeof r["group"] !== "string" || !r["group"].trim() || r["group"].length > 80 ||
            !Number.isInteger(r["cap"]) || r["cap"] < 1 || r["cap"] > 60)
          throw new Conflict("Điền tên chức vụ, bộ phận và số vị trí từ 1 đến 60.");
        const role = { name: r["name"].trim(), group: r["group"].trim(), cap: r["cap"] };
        if (Object.values(roles).some((x: any) => x.name.toLocaleLowerCase("vi") === role.name.toLocaleLowerCase("vi") && x.group.toLocaleLowerCase("vi") === role.group.toLocaleLowerCase("vi")))
          throw new Conflict("Chức vụ này đã có trong bộ phận.");
        roles[id] = role;
        L("Thêm chức vụ nhân sự", `${role.name} · ${role.group} · ${role.cap} vị trí`);
      }
      N[k] = roles;
      continue;
    }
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
      if (c["classId"] === "NS" && typeof c["slot"] === "string" && c["slot"].startsWith("ns:custom_")) {
        const match = c["slot"].match(/^ns:(custom_[a-f0-9]{24}):(\d+)$/);
        const roleId = match?.[1];
        const role = roleId ? N["staffRoles"]?.[roleId] : undefined;
        const pos = match ? Number(match[2]) : 0;
        if (!role || pos < 1 || pos > role.cap) throw new Conflict("Vị trí nhân sự không còn hợp lệ.");
      }
      if (c["owner"] === U["u"]) {
        const clash = N["ocs"].some((o: Any) => o["classId"] === c["classId"] && o["slot"] === c["slot"] && o["status"] !== "rejected");
        if (clash) throw new Conflict("Vị trí này vừa có người chọn, hãy chọn vị trí khác");
        N["ocs"].push({ ...c, owner: U["u"], status: "pending", pts: 0 });
        // Reviewers are told here, on the server: a player's page no longer knows who the admins are.
        if (!adm) {
          const where = c["classId"] === "NS" ? "vị trí nhân sự" : `lớp ${short(c["classId"])}`;
          const n = { t: "Có hồ sơ OC mới", b: `“${short(c["name"])}” đăng ký ${where} từ tài khoản ${U["u"]}.`, d: new Date().toLocaleString("vi-VN"), r: 0 };
          N["users"] = N["users"].map((x: Any) =>
            x["role"] === "super" || (x["role"] === "admin" && (!Array.isArray(x["perms"]) || x["perms"].includes("duyet")))
              ? { ...x, notifs: [{ ...n, id: rnd() }, ...(x["notifs"] ?? [])].slice(0, 50) } : x);
        }
      } else if (need("duyet")) { N["ocs"].push(c); L("Thêm OC", short(c["name"])); }
      continue;
    }
    if (eq(s, c)) continue;
    const own = s["owner"] === U["u"];
    const o: Any = { ...s };
    // content (everything except the managed fields)
    const managed = ["status", "pts", "owner", "classId", "slot", "id", "cm"]; // cm: last temple draw, server-only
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
      if (o["status"] !== s["status"] && o["status"] !== "approved") dirty = true;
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
    // OCs of an account being deleted are removed together with it below, under that permission.
    if (goneUsers.includes(s["owner"])) continue;
    if (s["owner"] === U["u"] || need("duyet")) {
      dirty = true;
      N["ocs"] = N["ocs"].filter((o: Any) => o["id"] !== id);
      if (s["owner"] !== U["u"]) L("Xóa OC", short(s["name"]));
    }
  }

  // classes
  let reorder = false;
  for (const c of D.classes?.up ?? []) {
    const i = N["classes"].findIndex((x: Any) => x["id"] === c["id"]);
    const s: Any | undefined = N["classes"][i];
    if (!s) { if (need("lop")) { N["classes"].push(c); reorder = true; L("Thêm lớp", short(c["id"])); } continue; }
    if (eq(s, c)) continue;
    const o: Any = { ...s };
    const rest = Object.keys({ ...s, ...c }).filter((k) => !["off", "pts", "id", "ord"].includes(k) && !eq(s[k], c[k]));
    if (rest.length && need("lop")) {
      for (const k of rest) o[k] = c[k];
      L(rest.includes("cap") ? "Đổi sĩ số lớp" : "Sửa lớp", `${s["id"]}: ${rest.map((k) => `${k} ${short(s[k])} → ${short(c[k])}`).join(", ")}`);
    }
    // "ord" is the display position chosen by class admins; the list is re-sorted once below.
    if (!eq(s["ord"], c["ord"]) && need("lop") && Number.isFinite(c["ord"])) { o["ord"] = c["ord"]; if (!reorder) L("Đổi thứ tự lớp"); reorder = true; }
    if (!eq(s["off"], c["off"]) && need("cv")) { o["off"] = c["off"]; L("Đổi chức vụ lớp", short(s["id"])); }
    if (!eq(s["pts"], c["pts"]) && need("diem")) { o["pts"] = c["pts"]; L("Cập nhật điểm lớp", `${s["id"]}: ${s["pts"] ?? 0} → ${c["pts"] ?? 0}`); }
    N["classes"][i] = o;
  }
  if (reorder)
    N["classes"] = N["classes"].map((c: Any, i: number) => ({ c, k: Number.isFinite(c["ord"]) ? c["ord"] : i, i }))
      .sort((a: Any, b: Any) => a["k"] - b["k"] || a["i"] - b["i"]).map((x: Any) => x["c"]);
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
    if (!self && !adm) continue; // a player may only touch their own account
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
    // Deleting an account removes everything it holds: its OCs, their class/staff slots, walls, offices and quest claims.
    if (s["role"] === "player" ? need("nguoi") : need("S")) {
      const gone = (N["ocs"] as Any[]).filter((o) => o["owner"] === u);
      N["users"] = N["users"].filter((x: Any) => x["u"] !== u);
      N["ocs"] = (N["ocs"] as Any[]).filter((o) => o["owner"] !== u);
      dirty = true;
      L("Xóa tài khoản", `${short(s["name"])} (${u})` + (gone.length ? ` · xoá kèm ${gone.length} OC: ${short(gone.map((o) => o["name"]).join(", "))}` : ""));
    }
  }
  if (dirty) tidy(N);

  if (denied.size) {
    throw new Forbidden("Bạn không có quyền: " + [...denied].map((p) => PERM_LABEL[p] ?? p).join(", ") + ". Thay đổi chưa được lưu.");
  }
  addAudit(N, U, log);
  return N;
}

/** Add to every approved OC atomically from the latest server balances, with a short retry ledger. */
export function applyBulkPoints(S: Any, Q: { id: string; amount: number; count: number; note: string }, U: Any) {
  if (!(U["role"] === "super" || (U["role"] === "admin" &&
      (!Array.isArray(U["perms"]) || U["perms"].includes("diem")))))
    throw new Forbidden("Bạn không có quyền: Điểm và BXH.");
  if (!/^[a-f0-9]{24}$/.test(Q.id) || !Number.isInteger(Q.amount) || Q.amount < 1 || Q.amount > 100000 ||
      typeof Q.note !== "string" || Q.note.length > 80)
    throw new Conflict("Nhập số điểm nguyên từ 1 đến 100.000.");
  const batches = (S["pointBatches"] ?? []) as Any[];
  const prior = batches.find((b) => b["id"] === Q.id && b["by"] === U["u"]);
  if (prior) {
    if (prior["amount"] !== Q.amount || prior["note"] !== Q.note) throw new Conflict("Lượt cộng điểm không hợp lệ.");
    return prior["count"] as number;
  }
  const ocs = ((S["ocs"] ?? []) as Any[]).filter((o) => o["status"] === "approved");
  if (!ocs.length) throw new Conflict("Chưa có OC đã duyệt để cộng điểm.");
  if (Q.count !== ocs.length) throw new Conflict("Số OC đã duyệt vừa thay đổi. Hãy kiểm tra và xác nhận lại.");
  const rows = ocs.map((o) => {
    const before = Number(o["pts"]) || 0, total = before + Q.amount;
    if (!Number.isSafeInteger(total) || total < 0) throw new Conflict("Điểm hiện tại của OC không hợp lệ.");
    return { o, total };
  });
  const ranks = (list: Any[]) => {
    const sorted = [...list].sort((a, b) => (Number(b["pts"]) || 0) - (Number(a["pts"]) || 0));
    let rank = 0, last: number | null = null;
    return Object.fromEntries(sorted.map((o, i) => {
      const pts = Number(o["pts"]) || 0;
      if (pts !== last) { rank = i + 1; last = pts; }
      return [o["id"], rank];
    }));
  };
  S["prev"] = { oc: ranks(ocs.filter((o) => o["status"] === "approved")), cls: ranks(S["classes"] ?? []) };
  const t = new Date().toISOString();
  const logs = rows.map(({ o, total }) => {
    o["pts"] = total;
    const owner = ((S["users"] ?? []) as Any[]).find((u) => u["u"] === o["owner"]);
    if (owner) owner["notifs"] = [{ id: rnd(), t: "Cập nhật điểm", b: `OC “${o["name"]}” +${Q.amount} điểm${Q.note ? ` (${Q.note})` : ""}. Tổng: ${total} điểm.`, d: new Date(t).toLocaleString("vi-VN"), r: 0 }, ...(owner["notifs"] ?? [])].slice(0, 50);
    return { id: rnd(), t, by: U["u"], kind: "oc", ref: o["id"], name: o["name"], delta: Q.amount, total, note: Q.note, batch: Q.id };
  });
  S["plog"] = [...logs, ...(S["plog"] ?? [])].slice(0, 300);
  S["pointBatches"] = [{ ...Q, by: U["u"] }, ...batches].slice(0, 100);
  addAudit(S, U, [{ act: "Cộng điểm tất cả OC đã duyệt", d: `+${Q.amount} điểm / OC · ${ocs.length} OC${Q.note ? ` · ${Q.note}` : ""}` }]);
  return ocs.length;
}

/** History of admin edits, written only by the server so nobody can skip or fake an entry. */
export function addAudit(N: Any, U: Any, entries: Any[]) {
  if (!entries.length) return;
  const t = new Date().toISOString();
  const rows = entries.map((e) => ({ id: rnd().slice(0, 8), t, u: U["u"], n: U["name"], act: e["act"], d: e["d"] ?? "" }));
  N["audit"] = [...rows.reverse(), ...((N["audit"] as Any[]) ?? [])].slice(0, 600);
}

export type QuestOp =
  | { op: "save"; m: Any }
  | { op: "del"; id: string }
  | { op: "take" | "drop" | "done" | "failed" | "kick"; id: string; oc: string };

/**
 * Quest board (S.nv). Admins holding the quest permission publish quests and confirm completion of their own;
 * a player may only take or give up a slot for an approved OC they own. Mutates S in place.
 */
export function applyQuest(S: Any, Q: QuestOp, U: Any, now: Date = new Date()): void {
  const sup = U["role"] === "super";
  const adm = sup || U["role"] === "admin";
  const canNv = sup || (adm && (Array.isArray(U["perms"]) ? U["perms"].includes("nv") : true));
  if (!Array.isArray(S["nv"])) S["nv"] = [];
  const list = S["nv"] as Any[];
  const ocs = (S["ocs"] ?? []) as Any[];
  const log: Any[] = [];
  const find = (id: string) => {
    const m = list.find((x) => x["id"] === id);
    if (!m) throw new Conflict("Nhiệm vụ này không còn nữa");
    return m;
  };
  const manage = (m: Any) => {
    if (!canNv) throw new Forbidden("Bạn không có quyền: Nhiệm vụ.");
    if (!sup && m["by"] !== U["u"]) throw new Forbidden("Chỉ quản trị viên ban hành nhiệm vụ này mới chỉnh được.");
  };
  const takers = (m: Any) => (m["tk"] = ((m["tk"] ?? []) as Any[]).filter((x) => ocs.some((o) => o["id"] === x["oc"]))) as Any[];

  if (Q.op === "save") {
    if (!canNv) throw new Forbidden("Bạn không có quyền: Nhiệm vụ.");
    const c = Q.m;
    const t = String(c["t"] ?? "").trim().slice(0, 120);
    const due = new Date(String(c["due"] ?? ""));
    const slots = Math.floor(Number(c["slots"]));
    const no = String(c["no"] ?? "");
    if (!t || isNaN(due.getTime()) || !(slots >= 1 && slots <= 99) || !/^0[1-5]$/.test(no))
      throw new Conflict("Hãy điền đủ tên nhiệm vụ, thời hạn và số slot (1–99) hợp lệ");
    const f = { no, t, b: String(c["b"] ?? "").slice(0, 3000), q: String(c["q"] ?? "").slice(0, 3000), slots, due: due.toISOString() };
    const old = c["id"] ? list.find((x) => x["id"] === c["id"]) : undefined;
    if (old) { manage(old); Object.assign(old, f); log.push({ act: "Sửa nhiệm vụ", d: t }); }
    else {
      list.unshift({ id: rnd().slice(0, 10), ...f, by: U["u"], byn: U["name"], at: now.toISOString(), tk: [] });
      log.push({ act: "Ban hành nhiệm vụ", d: `${t} · ${slots} slot · Điểm do QTV nhập riêng` });
    }
  } else if (Q.op === "del") {
    const m = find(Q.id); manage(m);
    S["nv"] = list.filter((x) => x !== m);
    log.push({ act: "Xóa nhiệm vụ", d: short(m["t"]) });
  } else {
    const m = find(Q.id);
    const tk = takers(m);
    const o = ocs.find((x) => x["id"] === Q.oc);
    const i = tk.findIndex((x) => x["oc"] === Q.oc);
    if (Q.op === "take") {
      if (!o || o["owner"] !== U["u"]) throw new Forbidden("Bạn chỉ nhận nhiệm vụ cho OC của mình.");
      if (o["status"] !== "approved") throw new Forbidden("OC cần được duyệt trước khi nhận nhiệm vụ.");
      if (new Date(m["due"]) < now) throw new Conflict("Nhiệm vụ đã hết hạn");
      if (i >= 0) throw new Conflict("OC này đã nhận nhiệm vụ này rồi");
      if (tk.length >= m["slots"]) throw new Conflict("Nhiệm vụ vừa đủ slot, hãy chọn nhiệm vụ khác");
      tk.push({ oc: o["id"], u: U["u"], n: o["name"], at: now.toISOString(), st: "doing" });
    } else if (Q.op === "drop") {
      if (!o || o["owner"] !== U["u"]) throw new Forbidden("Bạn chỉ hủy nhiệm vụ của OC mình.");
      if (i < 0 || tk[i]?.["st"] !== "doing") throw new Conflict("Nhiệm vụ này không ở trạng thái đang nhận");
      tk.splice(i, 1);
    } else {
      manage(m);
      const x = tk[i];
      if (!x || !o) throw new Conflict("OC này không còn nhận nhiệm vụ");
      if (Q.op === "kick") { tk.splice(i, 1); log.push({ act: "Gỡ người nhận nhiệm vụ", d: `${short(m["t"])}: ${short(o["name"])}` }); }
      else {
        if (x["st"] !== "doing") throw new Conflict("Nhiệm vụ này đã được xác nhận kết quả");
        const done = Q.op === "done";
        x["st"] = done ? "done" : "failed"; x["doneAt"] = now.toISOString();
        const owner = ((S["users"] ?? []) as Any[]).find((u) => u["u"] === o["owner"]);
        if (owner) owner["notifs"] = [{ id: rnd(), t: done ? "Hoàn thành nhiệm vụ" : "Không hoàn thành nhiệm vụ", b: `OC “${o["name"]}” được xác nhận ${done ? "hoàn thành" : "không hoàn thành"} “${m["t"]}”. Điểm do QTV cập nhật riêng sau khi kết thúc nhiệm vụ.`, d: now.toLocaleString("vi-VN"), r: 0 }, ...((owner["notifs"] ?? []) as Any[])].slice(0, 50);
        log.push({ act: done ? "Xác nhận hoàn thành nhiệm vụ" : "Xác nhận không hoàn thành nhiệm vụ", d: `${short(m["t"])}: ${short(o["name"])}` });
      }
    }
  }
  if (adm) addAudit(S, U, log);
}

/** Chùa Giải vận: each draw costs LUCK_COST and pays one of LUCK by its chance (percent). */
export const LUCK_COST = 30;
export const LUCK_WAIT = 24 * 3600 * 1000;
export const LUCK = [
  { k: "hh", n: "Hạ hạ", p: -10, c: 10 },
  { k: "h", n: "Hạ", p: 0, c: 30 },
  { k: "t", n: "Trung", p: 30, c: 35 },
  { k: "th", n: "Thượng", p: 50, c: 20 },
  { k: "tt", n: "Thượng thượng", p: 100, c: 5 },
] as const;
export function luckOf(r: number) {
  let acc = 0;
  for (const x of LUCK) { acc += x.c; if (r * 100 < acc) return x; }
  return LUCK[LUCK.length - 1]!;
}
const roll = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;

/**
 * One temple draw for an approved OC of the caller: at most one per 24 hours, only with enough points for the fee.
 * The fee and the prize go straight into the OC's points and into the transaction log (S.cm). Mutates S in place.
 */
export function applyLuck(S: Any, ocId: string, U: Any, now: Date = new Date(), r: number = roll()) {
  const o = ((S["ocs"] ?? []) as Any[]).find((x) => x["id"] === ocId);
  if (!o || o["owner"] !== U["u"]) throw new Forbidden("Bạn chỉ cầu may cho OC của mình.");
  if (o["status"] !== "approved") throw new Forbidden("OC cần được duyệt trước khi cầu may.");
  const last = o["cm"] ? new Date(o["cm"]).getTime() : 0;
  if (last && now.getTime() - last < LUCK_WAIT) throw new Conflict("OC này đã cầu may rồi, hãy quay lại khi đủ 24 tiếng.");
  const before = Number(o["pts"]) || 0;
  if (before < LUCK_COST) throw new Conflict(`OC cần có ít nhất ${LUCK_COST} điểm để cầu may.`);
  const k = luckOf(r);
  const total = Math.max(0, before - LUCK_COST + k.p);
  o["pts"] = total;
  o["cm"] = now.toISOString();
  const row = { id: rnd().slice(0, 10), t: o["cm"], u: U["u"], un: U["name"], oc: o["id"], n: o["name"], k: k.k, cost: LUCK_COST, win: k.p, before, total };
  S["cm"] = [row, ...((S["cm"] ?? []) as Any[])].slice(0, 3000);
  return row;
}

export { writeState };
