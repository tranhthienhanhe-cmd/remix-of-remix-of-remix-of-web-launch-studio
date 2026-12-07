import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const COOKIE = "nt_sess";
// The preview runs in a cross-site iframe where cookies can be blocked, so the token also travels in a header.
const readCookie = (r: Request) =>
  r.headers.get("x-nt-token")?.match(/^[a-f0-9]+$/)?.[0] ||
  r.headers.get("cookie")?.match(/(?:^|;\s*)nt_sess=([a-f0-9]+)/)?.[1];
const setCookie = (t: string | null) =>
  `${COOKIE}=${t ?? ""}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${t ? 2592000 : 0}`;
const fail = (error: string, status = 400) => Response.json({ ok: false, error }, { status });

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("init"), data: z.record(z.string(), z.any()) }),
  z.object({ action: z.literal("login"), u: z.string().max(40), p: z.string().max(200) }),
  z.object({ action: z.literal("logout") }),
  z.object({ action: z.literal("signup"), u: z.string(), n: z.string().min(1).max(60), p: z.string().min(8).max(200) }),
  z.object({ action: z.literal("password"), o: z.string().max(200), n: z.string().min(8).max(200) }),
  z.object({ action: z.literal("save"), data: z.record(z.string(), z.any()), base: z.array(z.string()) }),
]);

export const Route = createFileRoute("/api/site")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const S = await import("@/lib/site.server");
        const s = await S.loadState();
        const me = await S.sessionUser(readCookie(request), s);
        return Response.json({ ok: true, data: s && S.sanitize(s, me), me: me?.["u"] ?? null }, { headers: { "Cache-Control": "no-store" } });
      },
      POST: async ({ request }) => {
        const S = await import("@/lib/site.server");
        const raw = await request.text();
        if (raw.length > 25e6) return fail("Dữ liệu quá lớn");
        const parsed = Body.safeParse(JSON.parse(raw));
        if (!parsed.success) return fail("Yêu cầu không hợp lệ");
        const b = parsed.data;
        const token = readCookie(request);
        let s = await S.loadState();
        const reply = async (me: any, headers: Record<string, string> = {}) => {
          const st = await S.loadState();
          return Response.json({ ok: true, data: st && S.sanitize(st, me), me: me?.u ?? null, token: headers["x-nt-token"] }, { headers });
        };

        if (b.action === "init") {
          if (s) return reply(await S.sessionUser(token, s));
          const d = b.data;
          d["users"] = (d["users"] ?? []).filter((u: any) => u.u === "bqt");
          await S.writeState(d);
          return reply(null);
        }
        if (!s) return fail("Chưa có dữ liệu");
        if (b.action === "login") {
          const u = (s["users"] as any[]).find((x) => x.u === b.u.toLowerCase());
          if (!u || u.locked || (await S.sha(u.salt, b.p)) !== u.h) return fail("Sai thông tin hoặc tài khoản bị khóa", 401);
          const t = await S.newSession(u.u);
          return reply(u, { "Set-Cookie": setCookie(t), "x-nt-token": t });
        }
        if (b.action === "logout") {
          await S.endSession(token);
          return Response.json({ ok: true }, { headers: { "Set-Cookie": setCookie(null) } });
        }
        if (b.action === "signup") {
          const u = b.u.toLowerCase();
          if (!/^[a-z0-9_]{3,20}$/.test(u)) return fail("Tên đăng nhập 3–20 ký tự a-z, 0-9, _");
          if ((s["users"] as any[]).some((x) => x.u === u)) return fail("Tên đăng nhập đã tồn tại");
          const salt = [...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, "0")).join("");
          s["users"].push({
            u, name: b.n.trim(), salt, h: await S.sha(salt, b.p), role: "player",
            notifs: [{ id: salt, t: "Chào mừng đến Nhất Trung", b: "Tài khoản đã tạo xong và bạn đã được đăng nhập. Hãy chọn lớp ở trang Lớp học để đăng ký OC.", d: new Date().toLocaleString("vi-VN"), r: 0 }],
          });
          await S.writeState(s);
          const me = s["users"].find((x: any) => x.u === u);
          const t = await S.newSession(u);
          return reply(me, { "Set-Cookie": setCookie(t), "x-nt-token": t });
        }
        const me: any = await S.sessionUser(token, s);
        if (!me) return fail("Bạn cần đăng nhập lại", 401);
        if (b.action === "password") {
          if ((await S.sha(me.salt, b.o)) !== me.h) return fail("Mật khẩu hiện tại chưa đúng");
          me.salt = crypto.randomUUID().replace(/-/g, "");
          me.h = await S.sha(me.salt, b.n);
          await S.writeState(s);
          return reply(me);
        }
        try {
          s = S.merge(s, b.data, me, b.base);
        } catch (e) {
          if (e instanceof S.Conflict) return fail(e.message, 409);
          throw e;
        }
        await S.writeState(s);
        return reply(me);
      },
    },
  },
});
