import { describe, expect, it } from "vitest";
import { applyDiff, applyLuck, Conflict, Forbidden, luckOf, sanitize } from "@/lib/site.server";

const NOW = new Date("2026-12-20T12:00:00Z");
const base = (pts = 100): any => ({
  users: [
    { u: "bqt", name: "BQT", role: "super", salt: "s", h: "h" },
    { u: "hs", name: "HS", role: "player", salt: "s", h: "h" },
    { u: "hs2", name: "HS2", role: "player", salt: "s", h: "h" },
  ],
  ocs: [
    { id: "o1", owner: "hs", name: "A", classId: "10A1", slot: 1, status: "approved", pts },
    { id: "o2", owner: "hs2", name: "B", classId: "10A1", slot: 2, status: "pending", pts: 100 },
  ],
  classes: [{ id: "10A1", name: "Lớp 10A1", cap: 20 }],
});
const user = (s: any, u: string) => s.users.find((x: any) => x.u === u);

describe("Chùa Giải vận", () => {
  it("only admins receive the system probabilities; client values cannot replace them", () => {
    const s = base();
    s.luckOdds = { hh: 100 };
    expect(sanitize(s, null)).not.toHaveProperty("luckOdds");
    expect(sanitize(s, user(s, "hs"))).not.toHaveProperty("luckOdds");
    const odds = { hh: 10, h: 30, t: 35, th: 20, tt: 5 };
    expect(sanitize(s, user(s, "bqt"))["luckOdds"]).toEqual(odds);
    const admin = { u: "ad01", role: "admin", perms: [] };
    expect(sanitize(s, admin)["luckOdds"]).toEqual(odds);
    const n = applyDiff(s, { keys: { luckOdds: { hh: 0 } } }, admin);
    expect(sanitize(n, admin)["luckOdds"]).toEqual(odds);
  });

  it("pays -10, 0, 30, 50, 100 at 10%, 30%, 35%, 20%, 5%", () => {
    const count: Record<number, number> = {};
    for (let i = 0; i < 1000; i++) { const p = luckOf(i / 1000).p; count[p] = (count[p] ?? 0) + 1; }
    expect(count).toEqual({ [-10]: 100, 0: 300, 30: 350, 50: 200, 100: 50 });
  });

  it("a draw costs 30 points and adds the prize to the OC's points", () => {
    const s = base(100);
    const row = applyLuck(s, "o1", user(s, "hs"), NOW, 0.99);
    expect(row).toMatchObject({ cost: 30, win: 100, before: 100, total: 170, u: "hs", oc: "o1" });
    expect(s.ocs[0].pts).toBe(170);
    const s2 = base(100);
    applyLuck(s2, "o1", user(s2, "hs"), NOW, 0);
    expect(s2.ocs[0].pts).toBe(60);
  });

  it("an OC draws once, then again only after a full 24 hours", () => {
    const s = base(200);
    applyLuck(s, "o1", user(s, "hs"), NOW, 0.5);
    expect(() => applyLuck(s, "o1", user(s, "hs"), new Date(NOW.getTime() + 24 * 3600e3 - 1000), 0.5)).toThrow(Conflict);
    applyLuck(s, "o1", user(s, "hs"), new Date(NOW.getTime() + 24 * 3600e3), 0.5);
    expect(s.cm).toHaveLength(2);
  });

  it("an OC with fewer than 30 points cannot draw", () => {
    const s = base(29);
    expect(() => applyLuck(s, "o1", user(s, "hs"), NOW, 0.5)).toThrow(Conflict);
    expect(s.ocs[0].pts).toBe(29);
  });

  it("only the owner of an approved OC can draw", () => {
    const s = base();
    expect(() => applyLuck(s, "o1", user(s, "hs2"), NOW, 0.5)).toThrow(Forbidden);
    expect(() => applyLuck(s, "o2", user(s, "hs2"), NOW, 0.5)).toThrow(Forbidden);
  });

  it("a player cannot reset their own waiting time through a normal save", () => {
    const s = base();
    applyLuck(s, "o1", user(s, "hs"), NOW, 0.5);
    const n = applyDiff(s, { ocs: { up: [{ ...s.ocs[0], cm: "", quote: "q" }] } }, user(s, "hs"));
    expect(n["ocs"][0].cm).toBe(NOW.toISOString());
  });

  it("players see only their own transactions, admins see all, guests none", () => {
    const s = base();
    s.ocs[1].status = "approved";
    applyLuck(s, "o1", user(s, "hs"), NOW, 0.5);
    applyLuck(s, "o2", user(s, "hs2"), NOW, 0.5);
    expect(sanitize(s, user(s, "hs"))["cm"].map((x: any) => x.u)).toEqual(["hs"]);
    expect(sanitize(s, user(s, "bqt"))["cm"]).toHaveLength(2);
    expect(sanitize(s, null)["cm"]).toEqual([]);
  });
});
