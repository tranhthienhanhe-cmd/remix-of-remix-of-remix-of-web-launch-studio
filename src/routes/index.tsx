import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Trường Tư Thục Nhất Trung" },
      { name: "description", content: "Trang thông tin Trường Tư Thục Nhất Trung" },
      { property: "og:title", content: "Trường Tư Thục Nhất Trung" },
      { property: "og:description", content: "Trang thông tin Trường Tư Thục Nhất Trung" },
    ],
  }),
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
