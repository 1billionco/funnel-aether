import { renderToString } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { CookieConsent } from "@/components/marketing/cookie-consent";

describe("cookie consent", () => {
  const props = { posthogKey: "phc_test", posthogHost: "https://eu.i.posthog.com" };

  it("asks first-time visitors, with an equal choice to decline", () => {
    const html = renderToString(createElement(CookieConsent, { ...props, initial: null }));
    expect(html).toContain("Accept analytics");
    expect(html).toContain("No thanks");
    expect(html).toContain("only load if you say yes");
  });

  it("doesn't ask again once you've chosen, either way", () => {
    for (const initial of ["granted", "denied"] as const) {
      const html = renderToString(createElement(CookieConsent, { ...props, initial }));
      expect(html).not.toContain("Accept analytics");
    }
  });
});
