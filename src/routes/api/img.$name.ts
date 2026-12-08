import { createFileRoute } from "@tanstack/react-router";

// Serves pictures uploaded on the site (avatars, covers, post and page photos). They are public, like the pages that show them.
export const Route = createFileRoute("/api/img/$name")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const I = await import("@/lib/site-images.server");
        const m = I.IMG_NAME.exec(params.name);
        if (!m) return new Response("Not found", { status: 404 });
        const blob = await I.readImage(params.name);
        if (!blob) return new Response("Not found", { status: 404 });
        return new Response(blob, {
          headers: {
            "Content-Type": I.IMG_TYPE[m[1] ?? ""] ?? "image/jpeg",
            "Cache-Control": "public, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
            // Shown by copies of the page hosted on other domains too.
            "Access-Control-Allow-Origin": "*",
            "Cross-Origin-Resource-Policy": "cross-origin",
          },
        });
      },
    },
  },
});
