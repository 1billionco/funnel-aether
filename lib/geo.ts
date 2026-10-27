/**
 * The visitor's country from the host's geo headers, as a pricing hint only
 * (spec §7.4: GBP/NGN toggle, auto by geo hint). Never used for access or billing.
 */
export function countryHint(h: Headers): string | null {
  const direct = h.get("x-country") ?? h.get("x-vercel-ip-country") ?? h.get("cf-ipcountry");
  if (direct && /^[A-Za-z]{2}$/.test(direct)) return direct.toUpperCase();
  const nf = h.get("x-nf-geo"); // Netlify: base64 JSON { country: { code } }
  if (nf) {
    try {
      const code = JSON.parse(Buffer.from(nf, "base64").toString("utf8"))?.country?.code;
      if (typeof code === "string" && /^[A-Za-z]{2}$/.test(code)) return code.toUpperCase();
    } catch {
      return null;
    }
  }
  return null;
}
