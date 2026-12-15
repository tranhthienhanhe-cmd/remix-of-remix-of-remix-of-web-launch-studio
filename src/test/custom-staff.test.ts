import { describe, expect, it } from "vitest";
import { applyDiff, Conflict, Forbidden } from "@/lib/site.server";

const id = "custom_0123456789abcdef01234567";
const id2 = "custom_1123456789abcdef01234567";
const role = { name: "Chuyên viên hướng nghiệp", group: "Hỗ trợ học sinh", cap: 3 };
const admin = { u: "mod", name: "Mod", role: "admin", perms: [] };
const player = { u: "hs", name: "HS", role: "player" };
const base = () => ({ users: [admin, player], ocs: [], classes: [], audit: [] });

describe("custom staff roles", () => {
  it("allows an admin to add a role with three positions and records the author", () => {
    const n = applyDiff(base(), { keys: { staffRoles: { [id]: role } } }, admin);
    expect(n["staffRoles"][id]).toEqual(role);
    expect(n["audit"][0]).toMatchObject({ u: "mod", act: "Thêm chức vụ nhân sự" });
  });
  it("blocks players from adding staff roles", () => {
    expect(() => applyDiff(base(), { keys: { staffRoles: { [id]: role } } }, player)).toThrow(Forbidden);
  });
  it("keeps concurrent additions missing from the caller snapshot", () => {
    const s = { ...base(), staffRoles: { [id]: role } };
    const n = applyDiff(s, { keys: { staffRoles: { [id2]: { ...role, name: "Trợ lý học vụ" } } } }, admin);
    expect(Object.keys(n["staffRoles"])).toEqual([id, id2]);
  });
  it("does not allow an existing role to be overwritten", () => {
    const s = { ...base(), staffRoles: { [id]: role } };
    expect(() => applyDiff(s, { keys: { staffRoles: { [id]: { ...role, cap: 1 } } } }, admin)).toThrow(Conflict);
  });
  it("rejects invalid capacity and duplicate names", () => {
    for (const cap of [0, 61, 1.5])
      expect(() => applyDiff(base(), { keys: { staffRoles: { [id]: { ...role, cap } } } }, admin)).toThrow(Conflict);
    expect(() => applyDiff({ ...base(), staffRoles: { [id]: role } }, { keys: { staffRoles: { [id2]: role } } }, admin)).toThrow(Conflict);
  });
  it("allows registration in the third position, blocks a fourth position and double booking", () => {
    const s = { ...base(), staffRoles: { [id]: role } };
    const oc = { id: "o1", owner: "hs", classId: "NS", slot: `ns:${id}:3`, name: "An" };
    const n = applyDiff(s, { ocs: { up: [oc] } }, player);
    expect(n["ocs"][0]).toMatchObject({ slot: `ns:${id}:3`, status: "pending" });
    expect(() => applyDiff(s, { ocs: { up: [{ ...oc, slot: `ns:${id}:4` }] } }, player)).toThrow(Conflict);
    expect(() => applyDiff(n, { ocs: { up: [{ ...oc, id: "o2" }] } }, player)).toThrow(Conflict);
  });
});
describe("adding several staff roles", () => {
  it("keeps every earlier role when new ones are added one after another", () => {
    const a = applyDiff(base(), { keys: { staffRoles: { [id]: { name: "Bí thư đoàn trường", group: "BCH Chi Đoàn", cap: 1 } } } }, admin);
    const b = applyDiff(a, { keys: { staffRoles: { ...a["staffRoles"], [id2]: { name: "Phó BT đoàn trường", group: "BCH Chi Đoàn", cap: 1 } } } }, admin);
    const id3 = "custom_2123456789abcdef01234567";
    const c = applyDiff(b, { keys: { staffRoles: { [id3]: { name: "Nhân viên lao công", group: "Lao công", cap: 2 } } } }, admin);
    expect(Object.keys(c["staffRoles"])).toEqual([id, id2, id3]);
  });
});
