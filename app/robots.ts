import type { MetadataRoute } from "next";

/** Public marketing pages only; the app, admin, forms and APIs stay out of search. */
export default function robots(): MetadataRoute.Robots {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/pricing", "/waitlist", "/privacy", "/terms"],
        disallow: ["/admin", "/api/", "/f/", "/u/", "/r/", "/dev/", "/auth/", "/onboarding"],
      },
    ],
    sitemap: `${site}/sitemap.xml`,
  };
}
