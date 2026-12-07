import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";

// Share previews need an absolute image URL; derive it from the request host so it works on any domain.
const getOrigin = createServerFn({ method: "GET" }).handler(async () => {
  const u = getRequestUrl();
  return u.hostname === "localhost" ? u.origin : `https://${u.host}`;
});

const TITLE = "Trường Tư Thục Nhất Trung";
const DESC = "Trang thông tin Trường Tư Thục Nhất Trung – nội quy, lớp học, đăng ký OC và bảng xếp hạng.";

export const Route = createFileRoute("/")({
  loader: async () => ({ origin: await getOrigin() }),
  head: ({ loaderData }) => {
    const img = loaderData ? `${loaderData.origin}/og-cover.jpg` : undefined;
    return {
      meta: [
        { title: TITLE },
        { name: "description", content: DESC },
        { property: "og:title", content: TITLE },
        { property: "og:description", content: DESC },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
        ...(img
          ? [
              { property: "og:image", content: img },
              { property: "og:image:width", content: "1200" },
              { property: "og:image:height", content: "630" },
              { name: "twitter:image", content: img },
            ]
          : []),
      ],
    };
  },
  component: Index,
});

// The site is a self-contained HTML file served from public/site.html.
function Index() {
  return (
    <iframe
      src="/site.html"
      title="Trường Tư Thục Nhất Trung"
      className="fixed inset-0 h-full w-full border-0"
    />
  );
}
