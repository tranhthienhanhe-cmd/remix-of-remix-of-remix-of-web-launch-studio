import { describe, expect, it } from "vitest";
import { applyQuest, Conflict, Forbidden } from "@/lib/site.server";

const NOW = new Date("2026-12-10T00:00:00Z");
const base = () => ({
  users: [
    { u: "bqt", name: "BQT", role: "super" },
    { u: "ad1", name: "Ad 1", role: "admin", perms: ["nv"] },
    { u: "ad2", name: "Ad 2", role: "admin", perms: ["tb"] },
    { u: "hs", name: "HS", role: "player" },
    { u: "hs2", name: "HS2", role: "player" },
  ] as any[],
  ocs: [
    { id: "o1", owner: "hs", name: "A", status: "approved", pts: 5 },
    { id: "o2", owner: "hs2", name: "B", status: "approved", pts: 0 },
    { id: "o3", owner: "hs2", name: "C", status: "pending", pts: 0 },
  ] as any[],
  nv: [] as any[],
  audit: [] as any[],
});
const user = (s: any, u: string) => s.users.find((x: any) => x.u === u);
const quest = { no: "02", t: "Hỗ trợ tuyển sinh", b: "Nội dung", q: "Quy định", slots: 1, pts: 30, due: "2026-12-20T00:00:00Z" };
const withQuest = () => {
  const s = base();
  applyQuest(s, { op: "save", m: quest }, user(s, "ad1"), NOW);
  return { s, id: s.nv[0].id as string };
};

describe("quest board", () => {
  it("an admin with the quest permission publishes a quest under their name", () => {
    const { s } = withQuest();
    expect(s.nv[0]).toMatchObject({ t: "Hỗ trợ tuyển sinh", no: "02", by: "ad1", byn: "Ad 1", slots: 1, pts: 30 });
  });

  it("players and admins without the quest permission cannot publish", () => {
    const s = base();
    expect(() => applyQuest(s, { op: "save", m: quest }, user(s, "hs"), NOW)).toThrow(Forbidden);
    expect(() => applyQuest(s, { op: "save", m: quest }, user(s, "ad2"), NOW)).toThrow(Forbidden);
  });

  it("a player takes a quest only for their own approved OC", () => {
    const { s, id } = withQuest();
    expect(() => applyQuest(s, { op: "take", id, oc: "o2" }, user(s, "hs"), NOW)).toThrow(Forbidden);
    expect(() => applyQuest(s, { op: "take", id, oc: "o3" }, user(s, "hs2"), NOW)).toThrow(Forbidden);
    applyQuest(s, { op: "take", id, oc: "o1" }, user(s, "hs"), NOW);
    expect(s.nv[0].tk).toMatchObject([{ oc: "o1", st: "doing" }]);
  });

  it("a full quest and an expired quest cannot be taken", () => {
    const { s, id } = withQuest();
    applyQuest(s, { op: "take", id, oc: "o1" }, user(s, "hs"), NOW);
    expect(() => applyQuest(s, { op: "take", id, oc: "o2" }, user(s, "hs2"), NOW)).toThrow(Conflict);
    applyQuest(s, { op: "drop", id, oc: "o1" }, user(s, "hs"), NOW);
    expect(() => applyQuest(s, { op: "take", id, oc: "o2" }, user(s, "hs2"), new Date("2026-12-21T00:00:00Z"))).toThrow(Conflict);
  });

  it("only the issuing admin (or the top admin) confirms completion, which adds the quest's points once", () => {
    const { s, id } = withQuest();
    applyQuest(s, { op: "take", id, oc: "o1" }, user(s, "hs"), NOW);
    expect(() => applyQuest(s, { op: "done", id, oc: "o1" }, user(s, "hs"), NOW)).toThrow(Forbidden);
    expect(() => applyQuest(s, { op: "done", id, oc: "o1" }, user(s, "ad2"), NOW)).toThrow(Forbidden);
    applyQuest(s, { op: "done", id, oc: "o1" }, user(s, "ad1"), NOW);
    expect(s.ocs[0].pts).toBe(35);
    expect(() => applyQuest(s, { op: "done", id, oc: "o1" }, user(s, "bqt"), NOW)).toThrow(Conflict);
    expect(s.ocs[0].pts).toBe(35);
  });
});
