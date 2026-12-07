import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// Exercise the actual static site's visibility predicate, not its markup.
const html = readFileSync("public/site.html", "utf8");
const source = html.match(/function canViewSeasonCalendar\(user\)\{[^\n]+\}/)?.[0];
if (!source) throw new Error("Missing season calendar visibility predicate");
const canView = runInNewContext(`(${source})`) as (
  user: { role: string; locked?: boolean } | null,
) => boolean;

describe("Season 7 calendar visibility", () => {
  it("guests cannot view the calendar", () => {
    expect(canView(null)).toBe(false);
  });
  it("players cannot view the calendar", () => {
    expect(canView({ role: "player" })).toBe(false);
  });
  it("administrators can view the calendar", () => {
    expect(canView({ role: "admin" })).toBe(true);
  });
  it("the top administrator can view the calendar", () => {
    expect(canView({ role: "super" })).toBe(true);
  });
  it("locked administrator accounts cannot view the calendar", () => {
    expect(canView({ role: "admin", locked: true })).toBe(false);
  });
});