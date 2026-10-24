import type { Market } from "../credits/plans";

const COUNTRY_CODE: Record<Market, string> = { UK: "44", NG: "234" };

/**
 * Normalises a phone number to international digits for wa.me links.
 * Local numbers (leading 0) get the org's country code: 07700 900123 → 447700900123,
 * 0803 123 4567 → 2348031234567. Returns null when it can't be a real number.
 */
export function toWhatsAppNumber(phone: string | null | undefined, market: Market): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) {
    // already international
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0")) {
    digits = COUNTRY_CODE[market] + digits.slice(1);
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** WhatsApp click-to-chat link (spec §2: approved assets, never API sending). */
export function whatsAppLink(phone: string | null | undefined, market: Market, text?: string) {
  const number = toWhatsAppNumber(phone, market);
  if (!number) return null;
  return `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
