// Pictures uploaded on the site are kept as files in storage; the shared data only holds their links.
// Why: pictures inside the shared JSON made every page load and every refresh download all of them.
const BUCKET = "site-images";
const DATA_IMG = /^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/;
const EXT: Record<string, string> = { jpeg: "jpg", png: "png", webp: "webp", gif: "gif" };
const MAX_BYTES = 4_500_000;
const MAX_IMAGES = 40;

export const IMG_NAME = /^[a-f0-9]{32}\.(jpg|png|webp|gif)$/;
export const IMG_TYPE: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

export class ImageError extends Error {}

export type PutImage = (name: string, bytes: Uint8Array, type: string) => Promise<void>;

/** Returns a copy of `value` where every embedded picture has been stored with `put` and replaced by its link. */
export async function externalizeImages<T>(value: T, put: PutImage): Promise<T> {
  let count = 0;
  const walk = async (v: unknown): Promise<unknown> => {
    if (typeof v === "string") {
      if (v.length < 64 || !v.startsWith("data:image/")) return v;
      const m = DATA_IMG.exec(v);
      if (!m) throw new ImageError("Ảnh không đúng định dạng, hãy thử ảnh JPG hoặc PNG");
      if (++count > MAX_IMAGES) throw new ImageError("Quá nhiều ảnh trong một lần lưu");
      const bin = atob(m[2] ?? "");
      if (bin.length > MAX_BYTES) throw new ImageError("Ảnh quá lớn, hãy chọn ảnh nhỏ hơn");
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const hash = [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
      const ext = EXT[m[1] ?? ""] ?? "jpg";
      const name = `${hash}.${ext}`;
      await put(name, bytes, IMG_TYPE[ext] ?? "image/jpeg");
      return `/api/img/${name}`;
    }
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      for (const x of v) out.push(await walk(x));
      return out;
    }
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = await walk(x);
      return out;
    }
    return v;
  };
  return (await walk(value)) as T;
}

/** Stores a picture in the site's storage; the same picture always gets the same name, so retries are safe. */
export const putImage: PutImage = async (name, bytes, type) => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.storage.from(BUCKET).upload(name, bytes, { contentType: type, upsert: true, cacheControl: "31536000" });
  if (error) throw new ImageError("Chưa lưu được ảnh, hãy thử lại");
};

export async function readImage(name: string): Promise<Blob | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.storage.from(BUCKET).download(name);
  return data ?? null;
}
