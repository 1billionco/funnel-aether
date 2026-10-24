import { parseEnv, type Env } from "../env";

export interface OutboundEmail {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  tags?: { name: string; value: string }[];
  /** Same key → the provider sends at most once (retries are safe). */
  idempotencyKey: string;
}

export interface EmailProvider {
  readonly name: "resend" | "mock";
  readonly isMock: boolean;
  send(email: OutboundEmail): Promise<{ id: string }>;
}

/**
 * Resend over REST (field names checked against the official resend SDK
 * 6.34: POST /emails with reply_to, headers, tags; Idempotency-Key header).
 */
export class ResendProvider implements EmailProvider {
  readonly name = "resend" as const;
  readonly isMock = false;
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = "https://api.resend.com",
  ) {}

  async send(email: OutboundEmail) {
    const res = await fetch(`${this.baseUrl}/emails`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
        "idempotency-key": email.idempotencyKey,
      },
      body: JSON.stringify({
        from: email.from,
        to: [email.to],
        reply_to: email.replyTo,
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: email.headers,
        tags: email.tags,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id)
      throw new EmailSendError(body.message ?? `Resend ${res.status}`, res.status);
    return { id: body.id };
  }
}

export class EmailSendError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
  /** 4xx (except 429) won't succeed on retry. */
  get permanent() {
    return this.status >= 400 && this.status < 500 && this.status !== 429;
  }
}

/** Mock sender: nothing leaves the building. Kept in memory for tests and logged in dev. */
export const mockOutbox: OutboundEmail[] = [];

export class MockEmailProvider implements EmailProvider {
  readonly name = "mock" as const;
  readonly isMock = true;
  async send(email: OutboundEmail) {
    mockOutbox.push(email);
    if (mockOutbox.length > 500) mockOutbox.shift();
    if (process.env.NODE_ENV !== "test")
      console.info(`[email:mock] to=${email.to} subject="${email.subject}"`);
    return { id: `mock_${email.idempotencyKey}` };
  }
}

export function getEmailProvider(env: Env = parseEnv()): EmailProvider {
  return env.RESEND_API_KEY && env.EMAIL_FROM_DOMAIN
    ? new ResendProvider(env.RESEND_API_KEY)
    : new MockEmailProvider();
}

/** "Business Name" <hello@domain>. All tenants send from the verified domain (spec §8). */
export function fromAddress(businessName: string, env: Env = parseEnv()) {
  const domain = env.EMAIL_FROM_DOMAIN ?? "example.invalid";
  const display = businessName.replace(/["\\\r\n<>]/g, "").slice(0, 80) || "Funnel Aether";
  return `"${display}" <hello@${domain}>`;
}
