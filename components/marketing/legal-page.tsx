import { RichText } from "@/components/drafts/rich-text";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * Legal pages are drafts until a lawyer signs them off (CLAUDE.md). The
 * banner says so plainly; the <!-- DRAFT --> marker stays in the source.
 * Each "## " section becomes a real heading with an anchor (e.g. #cookies).
 */
export function LegalPage({
  title,
  updated,
  markdown,
}: {
  title: string;
  updated: string;
  markdown: string;
}) {
  const sections = markdown
    .replace(/^<!-- DRAFT: needs review -->\n?/, "")
    .split(/^## /m)
    .filter((s) => s.trim())
    .map((s) => {
      const [heading, ...rest] = s.split("\n");
      return { heading: heading!.trim(), body: rest.join("\n").trim() };
    });
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 md:px-8 md:py-16">
      <p className="mb-6 rounded-card border border-amber/40 bg-amber-tint p-3 text-sm">
        <strong>Draft.</strong> This page is being reviewed by a lawyer and isn&apos;t final yet.
        Anything in [square brackets] is still to be confirmed.
      </p>
      <h1 className="font-display text-3xl md:text-4xl">{title}</h1>
      <p className="mt-2 text-sm text-muted">{updated}</p>
      {sections.map((s) => (
        <section key={s.heading} id={slug(s.heading)} className="mt-8 scroll-mt-6">
          <h2 className="font-display text-xl">{s.heading}</h2>
          <RichText text={s.body} className="mt-2 leading-relaxed [&_li]:my-1 [&_p]:my-3" />
        </section>
      ))}
    </article>
  );
}
