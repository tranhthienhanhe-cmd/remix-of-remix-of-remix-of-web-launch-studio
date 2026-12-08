import { describe, expect, it } from "vitest";
import { externalizeImages, ImageError, IMG_NAME } from "@/lib/site-images.server";

const jpeg = "data:image/jpeg;base64," + btoa("x".repeat(200));

describe("uploaded pictures", () => {
  it("are stored as files and only their link stays in the shared data", async () => {
    const stored: string[] = [];
    const out = await externalizeImages(
      { ocs: { up: [{ id: "o1", name: "A", avatar: jpeg, posts: [{ img: jpeg, t: "hi" }] }] } },
      async (name) => { stored.push(name); },
    );
    const oc = out.ocs.up[0]!;
    expect(oc.avatar).toMatch(/^\/api\/img\/[a-f0-9]{32}\.jpg$/);
    expect(oc.posts[0]!.img).toBe(oc.avatar);
    expect(oc.name).toBe("A");
    expect(JSON.stringify(out)).not.toContain("data:image");
    expect(stored[0]).toMatch(IMG_NAME);
  });

  it("that are not real JPG/PNG/WEBP/GIF pictures are refused", async () => {
    const bad = "data:image/svg+xml;base64," + btoa("<svg onload=alert(1)>".repeat(5));
    await expect(externalizeImages({ avatar: bad }, async () => {})).rejects.toBeInstanceOf(ImageError);
  });
});
