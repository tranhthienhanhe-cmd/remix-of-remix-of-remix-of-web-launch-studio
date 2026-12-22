import { describe, expect, it } from "vitest";
import { applyDiff, Forbidden, sanitize } from "@/lib/site.server";

const base = () => ({
  users: [
    { u: "bqt", name: "BQT", role: "super", salt: "s", h: "h" },
    { u: "mod", name: "Mod", role: "admin", perms: ["tb"], salt: "s", h: "h" },
    { u: "hs", name: "HS", role: "player", salt: "s", h: "h" },
  ],
  ocs: [{ id: "o1", owner: "hs", name: "A", classId: "10A1", slot: 1, status: "pending", pts: 0 }],
  classes: [{ id: "10A1", name: "Lớp 10A1", cap: 20 }],
  notices: [],
  edits: {},
  audit: [],
});
const user = (s: any, u: string) => s.users.find((x: any) => x.u === u);

describe("admin permissions", () => {
  it("an admin without the 'Duyệt OC' permission cannot approve an OC", () => {
    const s = base();
    expect(() => applyDiff(s, { ocs: { up: [{ ...s.ocs[0], status: "approved" }] } }, user(s, "mod"))).toThrow(Forbidden);
  });

  it("an admin with the 'Thông báo' permission can post an announcement", () => {
    const s = base();
    const n = applyDiff(s, { keys: { notices: [{ id: "n1", t: "Hello" }] } }, user(s, "mod"));
    expect(n["notices"]).toHaveLength(1);
  });

  it("a player cannot approve their own OC", () => {
    const s = base();
    expect(() => applyDiff(s, { ocs: { up: [{ ...s.ocs[0], status: "approved" }] } }, user(s, "hs"))).toThrow(Forbidden);
  });

  it("a player can edit their OC script only until the OC is approved", () => {
    const s = base();
    const n = applyDiff(s, { ocs: { up: [{ ...s.ocs[0], bio: "mới" }] } }, user(s, "hs"));
    expect(n["ocs"][0].bio).toBe("mới");
    const ok = { ...s, ocs: [{ ...s.ocs[0], status: "approved" }] };
    expect(() => applyDiff(ok, { ocs: { up: [{ ...ok.ocs[0], bio: "mới" }] } }, user(ok, "hs"))).toThrow(Forbidden);
    expect(applyDiff(ok, { ocs: { up: [{ ...ok.ocs[0], quote: "q" }] } }, user(ok, "hs"))["ocs"][0].quote).toBe("q");
  });

  it("a player can edit their OC introduction even after the OC is approved", () => {
    const s = base();
    const ok = { ...s, ocs: [{ ...s.ocs[0], status: "approved" }] };
    expect(applyDiff(ok, { ocs: { up: [{ ...ok.ocs[0], intro: "xin chào" }] } }, user(ok, "hs"))["ocs"][0].intro).toBe("xin chào");
  });

  it("only an admin with the class permission can reorder classes", () => {
    const s = { ...base(), classes: [{ id: "10A2", name: "B", cap: 20 }, { id: "10A1", name: "A", cap: 20 }] };
    const up = { classes: { up: [{ ...s.classes[0], ord: 1 }, { ...s.classes[1], ord: 0 }] } };
    expect(() => applyDiff(s, up, user(s, "mod"))).toThrow(Forbidden);
    expect(() => applyDiff(s, up, user(s, "hs"))).toThrow(Forbidden);
    expect(applyDiff(s, up, user(s, "bqt"))["classes"].map((c: any) => c.id)).toEqual(["10A1", "10A2"]);
  });

  it("deleting a player account also removes their OCs, slots, class office and quest claims", () => {
    const s: any = {
      ...base(),
      users: [
        ...base().users,
        { u: "nguoi", name: "N", role: "admin", perms: ["nguoi"], salt: "s", h: "h" },
        { u: "hs2", name: "H2", role: "player", salt: "s", h: "h" },
      ],
      ocs: [
        { id: "o1", owner: "hs", name: "A", classId: "10A1", slot: 1, status: "approved", pts: 0 },
        { id: "o2", owner: "bqt", name: "B", classId: "10A1", slot: 2, status: "approved", pts: 0 },
      ],
      classes: [{ id: "10A1", name: "Lớp 10A1", cap: 20, off: { lt: "o1", lp: "o2", bt: "" } }],
      nv: [{ id: "q", t: "Q", tk: [{ oc: "o1", u: "hs", st: "doing" }, { oc: "o2", u: "bqt", st: "doing" }] }],
    };
    const del = { users: { del: ["hs"] }, ocs: { del: ["o1"] } };
    expect(() => applyDiff(s, del, user(s, "mod"))).toThrow(Forbidden);
    expect(() => applyDiff(s, { users: { del: ["hs2"] } }, user(s, "hs"))).toThrow(Forbidden);
    const n = applyDiff(s, del, user(s, "nguoi"));
    expect(n["users"].some((x: any) => x.u === "hs")).toBe(false);
    expect(n["ocs"].map((o: any) => o.id)).toEqual(["o2"]);
    expect(n["classes"][0].off).toEqual({ lt: "", lp: "o2", bt: "" });
    expect(n["nv"][0].tk.map((x: any) => x.oc)).toEqual(["o2"]);
    expect(() => applyDiff(s, { users: { del: ["mod"] } }, user(s, "nguoi"))).toThrow(Forbidden);
  });

  it("a rejected OC frees its slot, class office and unfinished quest claim", () => {
    const s: any = {
      ...base(),
      users: [...base().users, { u: "hs2", name: "H2", role: "player", salt: "s", h: "h" }],
      ocs: [{ id: "o1", owner: "hs", name: "A", classId: "10A1", slot: 1, status: "approved", pts: 0 }],
      classes: [{ id: "10A1", name: "Lớp 10A1", cap: 20, off: { lt: "o1", lp: "", bt: "" } }],
      nv: [{ id: "q", t: "Q", tk: [{ oc: "o1", u: "hs", st: "doing" }] }],
    };
    const n = applyDiff(s, { ocs: { up: [{ ...s.ocs[0], status: "rejected" }] } }, user(s, "bqt"));
    expect(n["ocs"][0].status).toBe("rejected");
    expect(n["classes"][0].off.lt).toBe("");
    expect(n["nv"][0].tk).toEqual([]);
    const again = applyDiff(n, { ocs: { up: [{ id: "o9", owner: "hs2", name: "C", classId: "10A1", slot: 1 }] } }, user(n, "hs2"));
    expect(again["ocs"].find((o: any) => o.id === "o9").status).toBe("pending");
  });

  it("a player cannot edit page content", () => {
    const s = base();
    expect(() => applyDiff(s, { keys: { edits: { "home.0": "x" } } }, user(s, "hs"))).toThrow(Forbidden);
  });

  it("only the top admin can grant permissions", () => {
    const s = base();
    const up = { users: { up: [{ ...user(s, "mod"), perms: ["tb", "duyet"] }] } };
    expect(() => applyDiff(s, up, user(s, "mod"))).toThrow(Forbidden);
    expect(user(applyDiff(s, up, user(s, "bqt")), "mod").perms).toEqual(["tb", "duyet"]);
  });

  it("admin edits are recorded with who made them", () => {
    const s = base();
    const n = applyDiff(s, { keys: { notices: [{ id: "n1", t: "Hello" }] } }, user(s, "mod"));
    expect(n["audit"][0]).toMatchObject({ u: "mod", act: "Đăng thông báo" });
  });

  it("only the top admin can read the edit history", () => {
    const s = { ...base(), audit: [{ id: "a", u: "mod", act: "x" }] };
    expect(sanitize(s, user(s, "mod"))["audit"]).toEqual([]);
    expect(sanitize(s, user(s, "bqt"))["audit"]).toHaveLength(1);
  });
});

describe("what each visitor's browser receives", () => {
  const full = () => {
    const s: any = base();
    s.ocs = [
      { id: "o1", owner: "hs", name: "A", classId: "10A1", slot: 1, status: "approved", fbLink: "https://fb.com/hs", note: "ghi chú", rulesAt: "t", bio: "kb" },
      { id: "o2", owner: "kh", name: "B", classId: "10A1", slot: 2, status: "pending", fbLink: "https://fb.com/kh", bio: "bí mật" },
      { id: "o3", owner: "kh", name: "C", classId: "10A1", slot: 3, status: "rejected", note: "lý do" },
    ];
    s.users.push({ u: "kh", name: "Khác", role: "player", salt: "s", h: "h" });
    s.plog = [{ id: "p", by: "mod", name: "A", delta: 5, total: 5 }];
    s.nv = [{ id: "q", by: "mod", byn: "Mod", t: "NV", tk: [{ u: "hs", oc: "o1", n: "A", st: "doing" }] }];
    return s;
  };
  it("a guest gets no account list, login names, contact links or rejected applications", () => {
    const out = sanitize(full(), null), txt = JSON.stringify(out);
    expect(out["users"]).toEqual([]);
    expect(out["ocs"].map((o: any) => o.id)).toEqual(["o1", "o2"]);
    expect(out["ocs"][1]).toEqual({ id: "o2", name: "B", classId: "10A1", slot: 2, status: "pending" });
    for (const secret of ["owner", "fb.com", "ghi chú", "lý do", "bí mật", '"by"', '"u":', '"salt"', '"h":'])
      expect(txt).not.toContain(secret);
  });
  it("a player gets only their own account and the private fields of their own OC", () => {
    const out = sanitize(full(), user(full(), "hs"));
    expect(out["users"].map((u: any) => u.u)).toEqual(["hs"]);
    expect(out["ocs"][0]).toMatchObject({ owner: "hs", fbLink: "https://fb.com/hs" });
    expect(out["ocs"][1]).not.toHaveProperty("owner");
    expect(out["nv"][0].tk[0].u).toBe("hs");
    expect(JSON.stringify(sanitize(full(), user(full(), "kh"))["nv"])).not.toContain('"u"');
  });
  it("an admin still gets everything except password data", () => {
    const out = sanitize(full(), user(full(), "mod"));
    expect(out["users"]).toHaveLength(4);
    expect(out["ocs"]).toHaveLength(3);
    expect(JSON.stringify(out)).not.toContain('"salt"');
  });
  it("a new application notifies the reviewers on the server, and a player cannot write to other accounts", () => {
    const s = full();
    const n = applyDiff(s, { ocs: { up: [{ id: "o9", owner: "hs", name: "Mới", classId: "10A1", slot: 9 }] } }, user(s, "hs"));
    expect(user(n, "bqt").notifs[0].t).toBe("Có hồ sơ OC mới");
    expect(user(n, "mod").notifs ?? []).toHaveLength(0);
    const m = applyDiff(s, { users: { up: [{ u: "kh", notifs: [{ id: "x", t: "giả" }] }] } }, user(s, "hs"));
    expect(user(m, "kh").notifs ?? []).toHaveLength(0);
  });
});
