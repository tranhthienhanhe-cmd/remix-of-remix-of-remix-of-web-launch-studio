import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const COOKIE = "nt_sess";
// The preview runs in a cross-site iframe where cookies can be blocked, so the token also travels in a header.
const readCookie = (r: Request) =>
  r.headers.get("x-nt-token")?.match(/^[a-f0-9]+$/)?.[0] ||
  r.headers.get("cookie")?.match(/(?:^|;\s*)nt_sess=([a-f0-9]+)/)?.[1];
const setCookie = (t: string | null) =>
  `${COOKIE}=${t ?? ""}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${t ? 2592000 : 0}`;
// The page may be hosted on another domain (e.g. Vercel) and call this API from there. The session travels in the
// x-nt-token header, never in a cookie, for those callers: no Allow-Credentials, so "*" exposes nothing extra.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-nt-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const cors = (r: Response) => {
  for (const [k, v] of Object.entries(CORS)) r.headers.set(k, v);
  return r;
};
const fail = (error: string, status = 400) => Response.json({ ok: false, error }, { status });

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("init"), data: z.record(z.string(), z.any()) }),
  z.object({ action: z.literal("login"), u: z.string().max(40), p: z.string().max(200) }),
  z.object({ action: z.literal("logout") }),
  z.object({
    action: z.literal("signup"),
    u: z.string(),
    n: z.string().min(1).max(60),
    p: z.string().min(8).max(200),
  }),
  z.object({
    action: z.literal("password"),
    o: z.string().max(200),
    n: z.string().min(8).max(200),
  }),
  z.object({
    action: z.literal("quest"),
    q: z.discriminatedUnion("op", [
      z.object({ op: z.literal("save"), m: z.record(z.string(), z.any()) }),
      z.object({ op: z.literal("del"), id: z.string().max(40) }),
      z.object({ op: z.enum(["take", "drop", "done", "failed", "kick"]), id: z.string().max(40), oc: z.string().max(40) }),
    ]),
  }),
  z.object({ action: z.literal("luck"), oc: z.string().max(40) }),
  z.object({ action: z.literal("bulkPoints"), id: z.string().regex(/^[a-f0-9]{24}$/), amount: z.number().int().min(1).max(100000), count: z.number().int().min(1), note: z.string().max(80) }),
  z.object({
    action: z.literal("save"),
    // A save sent while the page is closing (sendBeacon) cannot set headers, so the session token may ride in the body.
    tk: z
      .string()
      .regex(/^[a-f0-9]{1,64}$/)
      .optional(),
    diff: z.object({
      keys: z.record(z.string(), z.any()).optional(),
      ocs: z
        .object({
          up: z.array(z.record(z.string(), z.any())).optional(),
          del: z.array(z.string()).optional(),
        })
        .optional(),
      classes: z
        .object({
          up: z.array(z.record(z.string(), z.any())).optional(),
          del: z.array(z.string()).optional(),
        })
        .optional(),
      users: z
        .object({
          up: z.array(z.record(z.string(), z.any())).optional(),
          del: z.array(z.string()).optional(),
        })
        .optional(),
    }),
  }),
]);

export const Route = createFileRoute("/api/site")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      GET: async ({ request }) => cors(await get(request)),
      POST: async ({ request }) => cors(await post(request)),
    },
  },
});

const get = async (request: Request) => {
  {
    {
      const S = await import("@/lib/site.server");
      const s = await S.loadState();
      const me = await S.sessionUser(readCookie(request), s);
      return Response.json(
        { ok: true, data: s && S.sanitize(s, me), me: me?.["u"] ?? null },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
  }
};

const post = async (request: Request) => {
  {
    {
      const S = await import("@/lib/site.server");
      const raw = await request.text();
      if (raw.length > 25e6) return fail("Dữ liệu quá lớn");
      const parsed = Body.safeParse(JSON.parse(raw));
      if (!parsed.success) return fail("Yêu cầu không hợp lệ");
      const b = parsed.data;
      const token = readCookie(request) || (b.action === "save" ? b.tk : undefined);
      const s = await S.loadState();
      const reply = async (me: any, headers: Record<string, string> = {}) => {
        const st = await S.loadState();
        return Response.json(
          {
            ok: true,
            data: st && S.sanitize(st, me),
            me: me?.u ?? null,
            token: headers["x-nt-token"],
          },
          { headers },
        );
      };

      if (b.action === "init") {
        if (s) return reply(await S.sessionUser(token, s));
        const I = await import("@/lib/site-images.server");
        const d = await I.externalizeImages(b.data, I.putImage);
        d["users"] = (d["users"] ?? []).filter((u: any) => u.u === "bqt");
        await S.writeState(d);
        return reply(null);
      }
      if (!s) return fail("Chưa có dữ liệu");
      if (b.action === "login") {
        const u = (s["users"] as any[]).find((x) => x.u === b.u.toLowerCase());
        if (!u || u.locked || (await S.sha(u.salt, b.p)) !== u.h)
          return fail("Sai thông tin hoặc tài khoản bị khóa", 401);
        const t = await S.newSession(u.u);
        if (u.role === "admin" || u.role === "super") {
          await S.mutate((st) => S.addAudit(st, u, [{ act: "Đăng nhập", d: "" }]));
        }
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
        const salt = [...crypto.getRandomValues(new Uint8Array(12))]
          .map((x) => x.toString(16).padStart(2, "0"))
          .join("");
        const h = await S.sha(salt, b.p);
        const row = {
          u,
          name: b.n.trim(),
          salt,
          h,
          role: "player",
          notifs: [
            {
              id: salt,
              t: "Chào mừng đến Nhất Trung",
              b: "Tài khoản đã tạo xong và bạn đã được đăng nhập. Hãy chọn lớp ở trang Lớp học để đăng ký OC.",
              d: new Date().toLocaleString("vi-VN"),
              r: 0,
            },
          ],
        };
        const { out: taken } = await S.mutate((st) => {
          if ((st["users"] as any[]).some((x) => x.u === u)) return true;
          st["users"].push(row);
          return false;
        });
        if (taken) return fail("Tên đăng nhập đã tồn tại");
        const me = row;
        const t = await S.newSession(u);
        return reply(me, { "Set-Cookie": setCookie(t), "x-nt-token": t });
      }
      const me: any = await S.sessionUser(token, s);
      if (!me) return fail("Bạn cần đăng nhập lại", 401);
      if (b.action === "password") {
        if ((await S.sha(me.salt, b.o)) !== me.h) return fail("Mật khẩu hiện tại chưa đúng");
        const salt = crypto.randomUUID().replace(/-/g, "");
        const h = await S.sha(salt, b.n);
        await S.mutate((st) => {
          const u = (st["users"] as any[]).find((x) => x.u === me.u);
          if (u) {
            u.salt = salt;
            u.h = h;
          }
        });
        return reply(me);
      }
      if (b.action === "quest") {
        try {
          await S.mutate((st) => {
            const fresh = (st["users"] as any[]).find((x) => x.u === me.u) ?? me;
            S.applyQuest(st, b.q, fresh);
          });
        } catch (e) {
          if (e instanceof S.Conflict) return fail(e.message, 409);
          if (e instanceof S.Forbidden) return fail(e.message, 403);
          throw e;
        }
        return reply(me);
      }
      if (b.action === "bulkPoints") {
        try {
          const { out: count } = await S.mutate((st) => {
            const fresh = (st["users"] as any[]).find((x) => x.u === me.u);
            if (!fresh || fresh.locked) throw new S.Forbidden("Bạn cần đăng nhập lại.");
            return S.applyBulkPoints(st, b, fresh);
          });
          const st = await S.loadState();
          return Response.json({ ok: true, data: st && S.sanitize(st, me), me: me.u, count });
        } catch (e) {
          if (e instanceof S.Conflict) return fail(e.message, 409);
          if (e instanceof S.Forbidden) return fail(e.message, 403);
          throw e;
        }
      }
      if (b.action === "luck") {
        try {
          const { out } = await S.mutate((st) => {
            const fresh = (st["users"] as any[]).find((x) => x.u === me.u) ?? me;
            return S.applyLuck(st, b.oc, fresh);
          });
          const st = await S.loadState();
          return Response.json({ ok: true, data: st && S.sanitize(st, me), me: me.u, luck: out });
        } catch (e) {
          if (e instanceof S.Conflict) return fail(e.message, 409);
          if (e instanceof S.Forbidden) return fail(e.message, 403);
          throw e;
        }
      }
      const I = await import("@/lib/site-images.server");
      try {
        // Pictures in the change are stored as files first; the shared data keeps only their links.
        const diff = await I.externalizeImages(b.diff, I.putImage);
        await S.mutate((st) => {
          const fresh = (st["users"] as any[]).find((x) => x.u === me.u) ?? me;
          const next = S.applyDiff(st, diff as any, fresh);
          for (const k of Object.keys(st)) delete st[k];
          Object.assign(st, next);
        });
      } catch (e) {
        if (e instanceof S.Conflict) return fail(e.message, 409);
        if (e instanceof S.Forbidden) return fail(e.message, 403);
        if (e instanceof I.ImageError) return fail(e.message, 400);
        throw e;
      }
      return reply(me);
    }
  }
};
