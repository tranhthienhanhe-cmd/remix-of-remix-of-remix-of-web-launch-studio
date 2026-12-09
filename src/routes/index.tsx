import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";

// Share previews need an absolute image URL; derive it from the request host so it works on any domain.
const getOrigin = createServerFn({ method: "GET" }).handler(async () => {
  const u = getRequestUrl();
  return u.hostname === "localhost" ? u.origin : `https://${u.host}`;
});

const NAME = "Trường Tư Thục Nhất Trung";
const TITLE = "Trường Tư Thục Nhất Trung – Đăng ký OC & Bảng xếp hạng";
const DESC = "Trang thông tin Trường Tư Thục Nhất Trung – nội quy, lớp học, đăng ký OC và bảng xếp hạng.";

export const Route = createFileRoute("/")({
  loader: async () => ({ origin: await getOrigin() }),
  head: ({ loaderData }) => {
    const origin = loaderData?.origin;
    const img = origin ? `${origin}/og-cover.jpg` : undefined;
    return {
      // Canonical and structured data use the host the page was requested on, so each deployment points at itself.
      links: origin ? [{ rel: "canonical", href: `${origin}/` }] : [],
      scripts: origin
        ? [
            {
              type: "application/ld+json",
              children: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "WebSite",
                name: NAME,
                url: `${origin}/`,
                description: DESC,
                inLanguage: "vi",
                ...(img ? { image: img } : {}),
              }),
            },
          ]
        : [],
      meta: [
        { title: TITLE },
        { name: "description", content: DESC },
        { property: "og:title", content: TITLE },
        { property: "og:description", content: DESC },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
        ...(origin ? [{ property: "og:url", content: `${origin}/` }] : []),
        ...(img
          ? [
              { property: "og:image", content: img },
              { property: "og:image:width", content: "1200" },
              { property: "og:image:height", content: "630" },
              { property: "og:image:alt", content: NAME },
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
    <>
      {/* The visible page is the frame below; this heading names the page for screen readers and search engines. */}
      <h1 className="sr-only">{NAME}</h1>
      <p className="sr-only">{DESC}</p>
      <iframe
        src="/site.html"
        title={NAME}
        className="fixed inset-0 h-full w-full border-0"
      />
    </>
  );
}
