/**
 * Turns an approved email draft into a campaign email (spec §8):
 *  - plain-text draft → escaped HTML (nothing from the draft or the lead is
 *    ever inserted unescaped),
 *  - {first_name} and similar placeholders filled per lead,
 *  - links rewritten to our click redirect (click tracking is the primary
 *    engagement metric; there's no open-tracking pixel),
 *  - a footer with the business name and address, why they're getting it,
 *    and a one-click unsubscribe link, plus List-Unsubscribe headers.
 */
export interface RenderInput {
  body: string;
  subject: string;
  preheader?: string | null;
  firstName?: string | null;
  businessName: string;
  businessAddress: string;
  unsubscribeUrl: string;
  oneClickUrl: string;
  /** Builds the tracked URL for the i-th link in the email. */
  clickUrl: (index: number) => string;
  aiFooter?: boolean;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  links: string[];
  headers: Record<string, string>;
}

const PLACEHOLDER = /\{\{?\s*first[_ ]?name\s*\}?\}|\[\s*first[ _]?name\s*\]|\[\s*name\s*\]/gi;
const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/gi;

export function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** First name for greetings: the first word of their name, else a friendly fallback. */
export function greetingName(name?: string | null) {
  const first = name?.trim().split(/\s+/)[0];
  return first && first.length <= 40 ? first : "there";
}

/** Strips markdown emphasis the drafts sometimes contain; emails are plain and readable. */
function plain(s: string) {
  return s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/(^|\s)\*(\S.+?)\*(?=\s|$)/g, "$1$2");
}

export function renderCampaignEmail(input: RenderInput): RenderedEmail {
  const name = greetingName(input.firstName);
  const fill = (s: string) => s.replace(PLACEHOLDER, name);
  const subject = fill(input.subject)
    .replace(/[\r\n]+/g, " ")
    .slice(0, 200);
  const body = plain(fill(input.body)).trim();

  const links: string[] = [];
  const linkIndex = (url: string) => {
    const i = links.indexOf(url);
    if (i >= 0) return i;
    links.push(url);
    return links.length - 1;
  };

  // HTML: escape everything, then turn (escaped) URLs into tracked links.
  const paragraphs = body.split(/\n{2,}/).map((p) => {
    let html = "";
    let last = 0;
    for (const m of p.matchAll(URL_RE)) {
      html += escapeHtml(p.slice(last, m.index));
      const href = input.clickUrl(linkIndex(m[0]));
      html += `<a href="${escapeHtml(href)}" style="color:#0F766E">${escapeHtml(m[0])}</a>`;
      last = m.index! + m[0].length;
    }
    html += escapeHtml(p.slice(last));
    return `<p style="margin:0 0 16px">${html.replace(/\n/g, "<br>")}</p>`;
  });

  const reason = `You're getting this because you agreed to hear from ${input.businessName}.`;
  const aiNote = input.aiFooter ? "Drafted with AI, reviewed by a human." : null;
  const footerHtml = [
    aiNote ? `<p style="margin:0 0 8px">${escapeHtml(aiNote)}</p>` : "",
    `<p style="margin:0 0 8px">${escapeHtml(reason)}</p>`,
    `<p style="margin:0 0 8px">${escapeHtml(input.businessName)} · ${escapeHtml(input.businessAddress)}</p>`,
    `<p style="margin:0"><a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#6B6F7B">Unsubscribe</a></p>`,
  ].join("");
  const preheader = input.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(fill(input.preheader))}</div>`
    : "";

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head><body style="margin:0;background:#F7F5F0;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#15171F">${preheader}<div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="background:#ffffff;border:1px solid #E6E2D8;border-radius:10px;padding:24px;font-size:16px;line-height:1.55">${paragraphs.join("")}</div><div style="padding:16px 8px;font-size:12px;line-height:1.5;color:#6B6F7B">${footerHtml}</div></div></body></html>`;

  const text = [
    body,
    "",
    "—",
    aiNote,
    reason,
    `${input.businessName} · ${input.businessAddress}`,
    `Unsubscribe: ${input.unsubscribeUrl}`,
  ]
    .filter((l) => l !== null)
    .join("\n");

  return {
    subject,
    html,
    text,
    links,
    headers: {
      // RFC 8058 one-click unsubscribe (Gmail and Yahoo require it for bulk senders).
      "List-Unsubscribe": `<${input.oneClickUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
