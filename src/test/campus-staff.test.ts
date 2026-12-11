import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const html = readFileSync("public/site.html", "utf8");
const source = html.match(/const NSS=(\[[^;]+\]);/)?.[1];
if (!source) throw new Error("Missing staff slot data");
const slots = runInNewContext(source) as string[][];
const mapSource = html.match(/const Z=(\[[^;]+\]);/)?.[1];
if (!mapSource) throw new Error("Missing campus map data");
const zones = JSON.parse(mapSource) as [string, string, string, string, number, number, number, number, string, string[]][];

describe("campus additions", () => {
  it("opens exactly three distinct Canteen staff slots", () => {
    const canteen = slots.filter((s) => s[2] === "Bộ phận Canteen");
    expect(canteen).toHaveLength(3);
    expect(new Set(canteen.map((s) => s[0])).size).toBe(3);
  });
  it("opens exactly one school psychological consultant slot", () => {
    expect(slots.filter((s) => s[1] === "Chuyên viên tư vấn tâm lý học đường")).toHaveLength(1);
  });
  it("adds one roller skating and one ice skating zone without overlapping any existing footprint", () => {
    for (const id of ["pt", "tb"]) {
      const matches = zones.filter((z) => z[0] === id);
      expect(matches).toHaveLength(1);
      const zone = matches[0];
      if (!zone) throw new Error("Missing skating zone");
      const overlaps = zones.filter((z) => z[0] !== id && zone[4] < z[4] + z[6] && z[4] < zone[4] + zone[6] && zone[5] < z[5] + z[7] && z[5] < zone[5] + zone[7]);
      expect(overlaps).toEqual([]);
    }
  });
});