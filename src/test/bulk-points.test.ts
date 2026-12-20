import { describe, expect, it } from "vitest";
import { applyBulkPoints, applyDiff, Conflict, Forbidden, sanitize } from "@/lib/site.server";
const admin = { u: "mod", name: "Mod", role: "admin", perms: ["diem"] };
const base = (): any => ({ users: [admin, { u: "hs", role: "player", notifs: [] }], ocs: [
  { id: "a", name: "A", owner: "hs", status: "approved", pts: 20 },
  { id: "b", name: "B", owner: "hs", status: "pending", pts: 0 },
  { id: "c", name: "C", status: "rejected", pts: 7 },
], classes: [{ id: "10A1", pts: 50 }], audit: [] });
const q = { id: "a".repeat(24), amount: 100, count: 1, note: "Quà đầu mùa" };
describe("bulk OC points", () => {
  it("adds the entered amount only to approved OCs without changing class points or approval", () => {
    const s = base(); expect(applyBulkPoints(s, q, admin)).toBe(1);
    expect(s.ocs.map((o: any) => o.pts)).toEqual([120, 0, 7]);
    expect(s.ocs.map((o: any) => o.status)).toEqual(["approved", "pending", "rejected"]);
    expect(s.classes[0].pts).toBe(50);
    expect(s.plog.map((x: any) => [x.delta, x.total, x.by, x.note])).toEqual([[100,120,"mod",q.note]]);
    expect(s.users[1].notifs).toHaveLength(1);
    expect(s.audit[0].act).toBe("Cộng điểm tất cả OC đã duyệt");
  });
  it("denies players and administrators without point permission", () => {
    for (const u of [{ ...admin, perms: [] }, { ...admin, role: "player" }]) {
      const s = base(); expect(() => applyBulkPoints(s, q, u)).toThrow(Forbidden);
      expect(s.ocs[0].pts).toBe(20);
    }
    expect(applyBulkPoints(base(), q, { ...admin, role: "super", perms: [] })).toBe(1);
  });
  it("rejects invalid amounts before any OC changes", () => {
    for (const amount of [0, -1, 1.5, 100001, Infinity, NaN]) {
      const s = base(); expect(() => applyBulkPoints(s, { ...q, amount }, admin)).toThrow(Conflict);
      expect(s.ocs[0].pts).toBe(20);
    }
  });
  it("does not double-add a repeated request", () => {
    const s = base(); applyBulkPoints(s, q, admin); applyBulkPoints(s, q, admin);
    expect(s.ocs.map((o: any) => o.pts)).toEqual([120,0,7]);
    expect(s.plog).toHaveLength(1); expect(s.audit).toHaveLength(1);
  });
  it("uses latest balances for successive administrators", () => {
    const s = base(); applyBulkPoints(s, q, admin);
    applyBulkPoints(s, { ...q, id: "b".repeat(24), amount: 50 }, { ...admin, u: "mod2" });
    expect(s.ocs.map((o: any) => o.pts)).toEqual([170,0,7]);
  });
  it("requires re-confirmation when the OC count changes and rejects an empty list", () => {
    expect(() => applyBulkPoints(base(), { ...q, count: 2 }, admin)).toThrow(Conflict);
    const s = base(); s.ocs = s.ocs.filter((o: any) => o.status !== "approved"); expect(() => applyBulkPoints(s, q, admin)).toThrow(Conflict);
    expect(s.ocs.map((o: any) => o.pts)).toEqual([0,7]);
  });
  it("does not expose or allow replacing the retry ledger through normal saves", () => {
    const s = base(); applyBulkPoints(s, q, admin);
    expect(sanitize(s, admin)).not.toHaveProperty("pointBatches");
    expect(applyDiff(s, { keys: { pointBatches: [] } }, { ...admin, role: "super" })["pointBatches"]).toHaveLength(1);
  });
});
