/**
 * Demo businesses from the spec's personas (§11): Hartley & Co. Advisory
 * (Sarah, UK, Growth) and Chinedu Electronics & Home (Chinedu, Lagos, Free,
 * Lite mode). Demo orgs are flagged is_demo, so they never call paid APIs.
 *
 *   pnpm seed:demo                  local stack (from .env.local)
 *   pnpm seed:demo --remote-preview a preview/dev project you name in
 *                                   DEMO_SEED_TARGET (never production)
 *
 * Re-running replaces the two demo businesses. Every person, business and
 * number here is invented.
 */
import { randomBytes, randomUUID } from "node:crypto";

import { writeWeeklySummary } from "../lib/analytics/weekly-job";
import { processDocument } from "../lib/brand-voice/process";
import { DOC_TYPES } from "../lib/brand-voice/quality";
import { ensureCreditGrant } from "../lib/credits/ledger";
import type { ServiceSupabase } from "../lib/db/service";
import { createSupabaseServiceClient } from "../lib/db/service";
import type { Json } from "../lib/db/types";
import { dispatchDueSends } from "../lib/email/dispatch";
import { MockEmailProvider } from "../lib/email/provider";
import { captureLead, rescoreLeads } from "../lib/leads/capture";
import { defaultFormCopy, formSlug } from "../lib/leads/forms";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const host = (() => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
})();
const local = host === "127.0.0.1" || host === "localhost";
const remoteOk = process.argv.includes("--remote-preview") && process.env.DEMO_SEED_TARGET === host;
if (!local && !remoteOk) {
  console.error(
    `Refusing to seed ${host || "(no NEXT_PUBLIC_SUPABASE_URL)"}. Demo data is for the local stack or a ` +
      "preview project: pass --remote-preview and set DEMO_SEED_TARGET to that project's host. Never production.",
  );
  process.exit(1);
}

const db = createSupabaseServiceClient() as ServiceSupabase | null;
if (!db) {
  console.error("SUPABASE_SERVICE_ROLE_KEY is required.");
  process.exit(1);
}
const svc = db;
const password = process.env.DEMO_PASSWORD ?? randomBytes(9).toString("base64url");
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

async function resetUser(email: string, fullName: string) {
  for (let page = 1; page < 50; page++) {
    const { data } = await svc.auth.admin.listUsers({ page, perPage: 200 });
    const found = data.users.find((u) => u.email === email);
    if (found) {
      const { data: owned } = await svc
        .from("organizations")
        .select("id")
        .eq("created_by", found.id);
      for (const o of owned ?? []) await svc.from("organizations").delete().eq("id", o.id);
      await svc.auth.admin.deleteUser(found.id);
      break;
    }
    if (data.users.length < 200) break;
  }
  const { data, error } = await svc.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  return data.user;
}

interface Persona {
  email: string;
  fullName: string;
  business: string;
  market: "UK" | "NG";
  plan: "free" | "growth";
  campaign?: boolean;
  brand: Record<string, Json>;
  documents: { title: string; doc_type: (typeof DOC_TYPES)[number]; text: string }[];
  drafts: {
    type: "social_post" | "email" | "whatsapp";
    channel: string;
    title: string;
    body: string;
    status: "pending" | "approved" | "rejected" | "posted";
    score: number;
    metadata?: Json;
  }[];
  leads: {
    name: string;
    email?: string;
    phone?: string;
    company?: string;
    message?: string;
    source: "form" | "manual" | "import";
    consent: boolean;
    whatsapp: boolean;
    status: "new" | "contacted" | "qualified" | "customer" | "lost";
    daysAgo: number;
    utm?: Record<string, string>;
  }[];
}

async function seed(p: Persona) {
  const user = await resetUser(p.email, p.fullName);
  const code = `DEMO-${randomBytes(4).toString("hex").toUpperCase()}`;
  await svc.from("beta_invites").insert({ code, max_uses: 1, note: "demo seed" });
  const { data: org, error } = await svc.rpc("create_organization", {
    p_user: user.id,
    p_name: p.business,
    p_market: p.market,
    p_invite_code: code,
  });
  if (error || !org) throw error ?? new Error("create_organization failed");
  await svc
    .from("organizations")
    .update({ is_demo: true, plan: p.plan, onboarding_completed_at: ago(20) })
    .eq("id", org.id);
  const { data: brand } = await svc
    .from("brands")
    .insert({ org_id: org.id, name: p.business, ...p.brand })
    .select()
    .single();
  if (!brand) throw new Error("brand insert failed");
  await ensureCreditGrant(svc, { ...org, plan: p.plan });

  for (const doc of p.documents) {
    const id = randomUUID();
    const path = `${org.id}/${brand.id}/${id}/paste.txt`;
    await svc.storage
      .from("brand-docs")
      .upload(path, new Blob([doc.text], { type: "text/plain" }), { contentType: "text/plain" });
    const { error: docError } = await svc.from("brand_documents").insert({
      id,
      org_id: org.id,
      brand_id: brand.id,
      title: doc.title,
      doc_type: doc.doc_type,
      source: "paste",
      mime: "text/plain",
      size_bytes: Buffer.byteLength(doc.text),
      storage_path: path,
      status: "queued",
      created_by: user.id,
    });
    if (docError) throw docError;
    await processDocument(svc, id);
  }

  for (const [i, d] of p.drafts.entries()) {
    const decided = d.status !== "pending";
    await svc.from("drafts").insert({
      org_id: org.id,
      brand_id: brand.id,
      type: d.type,
      channel: d.channel,
      title: d.title,
      body: d.body,
      metadata: d.metadata ?? {},
      status: d.status,
      brand_match_score: d.score,
      brand_match_reasons: [],
      model_used: "mock",
      tier: "fast",
      router_reason: "free_plan_fast",
      is_mock: true,
      credits_used: 250,
      created_by: user.id,
      approved_by: d.status === "approved" || d.status === "posted" ? user.id : null,
      approved_at: decided && d.status !== "rejected" ? ago(10 - i) : null,
      posted_at: d.status === "posted" ? ago(9 - i) : null,
      rejected_reason: d.status === "rejected" ? "Too salesy for us" : null,
      created_at: ago(12 - i),
    });
  }

  const copy = defaultFormCopy(p.business, p.market);
  const { data: form } = await svc
    .from("forms")
    .insert({
      org_id: org.id,
      brand_id: brand.id,
      slug: formSlug(p.business),
      title: copy.title,
      intro: copy.intro,
      fields: copy.fields,
      consent_text: copy.consentText,
      whatsapp_opt_in_text: copy.whatsappOptInText,
      thank_you: copy.thankYou,
      created_by: user.id,
    })
    .select()
    .single();

  const ids: string[] = [];
  for (const l of p.leads) {
    const r = await captureLead(svc, {
      org: { id: org.id, plan: p.plan, market: p.market },
      source: l.source,
      formId: l.source === "form" ? form?.id : null,
      name: l.name,
      email: l.email,
      phone: l.phone,
      company: l.company,
      message: l.message,
      whatsappOptIn: l.whatsapp,
      emailConsent: l.consent,
      consentText: l.consent ? copy.consentText : null,
      utm: l.utm,
      actorId: l.source === "form" ? null : user.id,
    });
    if (!r.ok) throw new Error(`lead ${l.name} failed`);
    ids.push(r.leadId);
    await svc
      .from("leads")
      .update({
        status: l.status,
        created_at: ago(l.daysAgo),
        last_activity_at: ago(l.daysAgo),
        ...(l.consent ? { consent_at: ago(l.daysAgo) } : {}),
      })
      .eq("id", r.leadId);
    await svc
      .from("lead_events")
      .update({ at: ago(l.daysAgo) })
      .eq("lead_id", r.leadId);
  }
  await rescoreLeads(svc, org.id, ids);
  if (p.campaign) await seedCampaign(org.id, brand.id, user.id);
  // Two weeks of summaries for the archive on Analytics.
  await writeWeeklySummary(svc, org.id, new Date(Date.now() - 7 * DAY));
  await writeWeeklySummary(svc, org.id);
  return { org, user };
}

/** One live 2-step email campaign, sent through the real dispatcher with the mock sender. */
async function seedCampaign(orgId: string, brandId: string, userId: string) {
  await svc
    .from("organizations")
    .update({ business_address: "1 Example Street, Canterbury CT1 1AA" })
    .eq("id", orgId);
  const emails = [
    {
      subject: "Thanks for getting in touch",
      body: "Hi {first_name},\n\nThanks for getting in touch with Hartley & Co. We'll reply properly within one working day.\n\nIn the meantime, here's how we work: a fixed monthly fee, plain English and same-day replies. You can book a free 20-minute call at https://example.com/book\n\nSarah",
    },
    {
      subject: "One tip before your year end",
      body: "Hi {first_name},\n\nA quick tip: put aside a share of every invoice for tax as soon as you're paid. It makes January far less stressful.\n\nIf you'd like us to look at your numbers, just reply to this email.\n\nSarah",
    },
  ];
  const draftIds: string[] = [];
  for (const e of emails) {
    const { data } = await svc
      .from("drafts")
      .insert({
        org_id: orgId,
        brand_id: brandId,
        type: "email",
        channel: "email",
        title: e.subject,
        body: e.body,
        metadata: { subject: e.subject },
        status: "approved",
        brand_match_score: 84,
        model_used: "mock",
        tier: "fast",
        is_mock: true,
        created_by: userId,
        approved_by: userId,
        approved_at: ago(6),
      })
      .select("id")
      .single();
    draftIds.push(data!.id);
  }
  const { data: campaign } = await svc
    .from("campaigns")
    .insert({
      org_id: orgId,
      brand_id: brandId,
      name: "Welcome new enquiries",
      goal: "Turn new enquiries into booked calls",
      audience_filter: { sources: ["form"] },
      status: "active",
      activated_at: ago(5),
      activated_by: userId,
      created_by: userId,
    })
    .select("id")
    .single();
  await svc.from("campaign_steps").insert(
    draftIds.map((draft_id, i) => ({
      org_id: orgId,
      campaign_id: campaign!.id,
      position: i + 1,
      delay_hours: i === 0 ? 0 : 72,
      draft_id,
    })),
  );
  const { data: leads } = await svc
    .from("leads")
    .select("id")
    .eq("org_id", orgId)
    .eq("source", "form")
    .eq("email_marketing_consent", true);
  await svc.from("campaign_enrollments").insert(
    (leads ?? []).map((l) => ({
      org_id: orgId,
      campaign_id: campaign!.id,
      lead_id: l.id,
      next_position: 1,
      next_send_at: ago(0.01),
    })),
  );
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? "http://127.0.0.1:3100";
  await dispatchDueSends(svc, { origin, provider: new MockEmailProvider() });
}

const first = [
  "Priya",
  "Tom",
  "Hannah",
  "Marcus",
  "Aisha",
  "Gareth",
  "Olivia",
  "Ben",
  "Chloe",
  "Imran",
  "Lucy",
  "Daniel",
  "Rosie",
  "Sam",
  "Ellie",
  "Josh",
  "Grace",
  "Nathan",
  "Fatima",
  "Oscar",
  "Megan",
  "Ryan",
  "Zara",
  "Callum",
  "Holly",
];
const last = [
  "Shah",
  "Fletcher",
  "Moore",
  "Bennett",
  "Khan",
  "Price",
  "Ward",
  "Collins",
  "Hughes",
  "Ali",
  "Turner",
  "Wright",
  "Clarke",
  "Hall",
  "Wood",
  "Green",
  "Baker",
  "Hill",
  "Patel",
  "Cooper",
  "Kelly",
  "Evans",
  "Begum",
  "Reid",
  "Mason",
];
const ukTrades = [
  "Café",
  "Plumbing",
  "Dental",
  "Design Studio",
  "Lettings",
  "Florist",
  "Garage",
  "Gym",
  "Bakery",
  "Salon",
];

const sarah: Persona = {
  email: "sarah@demo.funnelaether.test",
  fullName: "Sarah Hartley",
  business: "Hartley & Co. Advisory",
  campaign: true,
  market: "UK",
  plan: "growth",
  brand: {
    industry: "Accountancy",
    offer: "Bookkeeping, VAT returns, year-end accounts and payroll for small businesses",
    audience:
      "Owners of small firms (1–20 staff) in Kent and London who want fewer surprises from HMRC",
    tone_sliders: { formal: 60, serious: 55, concise: 65, reassuring: 70 },
    do_say: ["plain English", "fixed monthly fee", "no jargon"],
    dont_say: ["guaranteed savings", "loophole"],
    compliance_rules: [
      "Don't promise specific tax savings",
      "Don't give personal tax advice in posts",
    ],
    example_ctas: ["Book a free 20-minute call"],
    primary_language: "en-GB",
    summary:
      "Hartley & Co. writes like a calm, organised accountant who explains things in plain English. Reassuring, practical and never pushy, with a clear next step.",
    summary_status: "approved",
  },
  documents: [
    {
      title: "About us",
      doc_type: "website_copy",
      text: "We're Hartley & Co., a small accountancy practice in Kent. We look after bookkeeping, VAT, payroll and year-end accounts for around 120 small businesses. Our clients tell us the best thing about working with us is that they always know what's happening and what it will cost. We agree a fixed monthly fee up front, we answer emails the same day, and we explain everything in plain English. If you'd like a second opinion on your books, book a free 20-minute call.",
    },
    {
      title: "January newsletter",
      doc_type: "email_templates",
      text: "Subject: Your self-assessment checklist\n\nHi there,\n\nThe 31 January deadline is closer than it looks. Here's the short list we send every client: gather your P60, any interest statements, and records of expenses. If anything has changed this year — a new rental property, a side business — tell us early so there are no surprises. As always, reply to this email if you're unsure about anything. We're happy to help.\n\nSarah",
    },
    {
      title: "LinkedIn posts",
      doc_type: "social_posts",
      text: "Three things we wish every new business owner knew: keep business and personal spending separate from day one; put aside a share of every invoice for tax; and don't wait until year end to look at your numbers. A quick monthly check saves a lot of stress.\n\nWe've just welcomed our 120th client. Thank you to everyone who has trusted us with their books.",
    },
  ],
  drafts: [
    {
      type: "social_post",
      channel: "linkedin",
      title: "VAT deadline reminder",
      body: "VAT returns for the quarter to 30 September are due on 7 November. If your records are in a shoebox, now is the time to sort them. Need a hand? Book a free 20-minute call and we'll tell you exactly where you stand.",
      status: "pending",
      score: 82,
    },
    {
      type: "email",
      channel: "email",
      title: "Autumn check-in",
      body: "Hi {first_name},\n\nA quick autumn check-in: are your books up to date for the half year? A tidy set of records now makes year end faster and cheaper.\n\nReply to this email if you'd like us to take a look.\n\nSarah",
      status: "pending",
      score: 76,
      metadata: {
        subject: "Is your half year in order?",
        preheader: "A quick check now saves stress later",
      },
    },
    {
      type: "social_post",
      channel: "linkedin",
      title: "Receipts tip",
      body: "Snap every receipt the day you get it. A phone photo is enough for most expenses, and it means nothing gets lost by the time your accounts are due.",
      status: "posted",
      score: 88,
    },
    {
      type: "email",
      channel: "email",
      title: "Welcome email",
      body: "Welcome to Hartley & Co. Here's what happens next: we'll set up your bookkeeping, agree your monthly fee and send you a simple checklist.",
      status: "approved",
      score: 79,
      metadata: { subject: "Welcome to Hartley & Co.", preheader: "Here's what happens next" },
    },
    {
      type: "social_post",
      channel: "linkedin",
      title: "Too salesy",
      body: "SAVE THOUSANDS on tax with our secret tips!!!",
      status: "rejected",
      score: 31,
    },
  ],
  leads: Array.from({ length: 25 }, (_, i) => {
    const name = `${first[i]} ${last[i]}`;
    const trade = ukTrades[i % ukTrades.length];
    const source = (["form", "form", "manual", "import", "form"] as const)[i % 5];
    return {
      name,
      email: `${first[i]!.toLowerCase()}.${last[i]!.toLowerCase()}@example.co.uk`,
      phone: i % 3 === 0 ? `07700 900${String(100 + i).padStart(3, "0")}` : undefined,
      company: `${last[i]} ${trade}`,
      message:
        i % 2 === 0
          ? `Looking for help with ${["VAT returns", "payroll for 4 staff", "year-end accounts", "bookkeeping"][i % 4]} for my ${trade!.toLowerCase()}.`
          : undefined,
      source,
      consent: i % 4 !== 3,
      whatsapp: false,
      status: (["new", "contacted", "qualified", "customer", "new", "lost"] as const)[i % 6],
      daysAgo: [1, 2, 3, 5, 8, 12, 18, 25, 40, 70][i % 10]!,
      utm:
        source === "form"
          ? { utm_source: ["linkedin", "google", "newsletter"][i % 3]! }
          : undefined,
    };
  }),
};

const ngFirst = [
  "Amaka",
  "Tunde",
  "Ngozi",
  "Emeka",
  "Bisi",
  "Chioma",
  "Seun",
  "Ifeanyi",
  "Folake",
  "Kelechi",
  "Yetunde",
  "Obinna",
  "Halima",
  "Dayo",
  "Uche",
];
const ngLast = [
  "Okafor",
  "Adeyemi",
  "Eze",
  "Balogun",
  "Nwosu",
  "Ibrahim",
  "Okonkwo",
  "Bello",
  "Adebayo",
  "Obi",
  "Lawal",
  "Chukwu",
  "Musa",
  "Ogunleye",
  "Onyeka",
];

const chinedu: Persona = {
  email: "chinedu@demo.funnelaether.test",
  fullName: "Chinedu Okafor",
  business: "Chinedu Electronics & Home",
  market: "NG",
  plan: "free",
  brand: {
    industry: "Electronics retail",
    offer: "Phones, TVs, fridges and home appliances with delivery across Lagos. Pay on delivery.",
    audience: "Young families and small shop owners in Lagos who buy on WhatsApp",
    tone_sliders: { formal: 25, serious: 35, concise: 80, reassuring: 60 },
    do_say: ["original products", "pay on delivery", "same-day delivery in Lagos"],
    dont_say: ["cheapest in Nigeria", "guaranteed"],
    compliance_rules: ["Only mention prices the owner has confirmed"],
    example_ctas: ["Send us a WhatsApp message"],
    whatsapp_number: "0700 000 0000",
    primary_language: "en-NG",
    summary:
      "Chinedu Electronics talks like a friendly shop owner on WhatsApp: short, warm and direct, with clear delivery details and an easy way to order.",
    summary_status: "approved",
  },
  documents: [
    {
      title: "WhatsApp status posts",
      doc_type: "social_posts",
      text: "New stock just landed! 43-inch smart TVs, original, with warranty. Delivery anywhere in Lagos. Pay when it arrives. Send us a message to order.\n\nWeekend special: buy any fridge and we'll deliver free within Lagos Mainland. Message us before Sunday evening.",
    },
  ],
  drafts: [
    {
      type: "whatsapp",
      channel: "whatsapp",
      title: "Weekend promo",
      body: "Weekend special 🎉 Free delivery on all fridges within Lagos Mainland this Saturday and Sunday. Original products, pay on delivery. Send us a message to order!",
      status: "pending",
      score: 84,
    },
    {
      type: "whatsapp",
      channel: "whatsapp",
      title: "New phones",
      body: "New phones in stock today. Original, sealed, with warranty. Message us for prices and same-day delivery in Lagos.",
      status: "posted",
      score: 80,
    },
    {
      type: "social_post",
      channel: "instagram",
      title: "Customer thank you",
      body: "Thank you for shopping with us this month! We delivered to over 50 homes across Lagos. Your support keeps us going.",
      status: "approved",
      score: 72,
    },
  ],
  leads: Array.from({ length: 15 }, (_, i) => ({
    name: `${ngFirst[i]} ${ngLast[i]}`,
    phone: `0803 555 01${String(10 + i)}`,
    email: i % 3 === 0 ? `${ngFirst[i]!.toLowerCase()}@example.com.ng` : undefined,
    message:
      i % 2 === 0
        ? `Do you have ${["a 43-inch TV", "a double-door fridge", "an iPhone", "a standing fan", "a microwave"][i % 5]} in stock? I'm in ${["Yaba", "Ikeja", "Surulere", "Lekki", "Ajah"][i % 5]}.`
        : undefined,
    source: i % 4 === 3 ? ("manual" as const) : ("form" as const),
    consent: i % 3 === 0,
    whatsapp: i % 5 !== 4,
    status: (["new", "contacted", "customer", "new", "qualified"] as const)[i % 5],
    daysAgo: [0, 1, 2, 4, 6, 9, 15, 30][i % 8]!,
    utm: i % 2 === 0 ? { ref: i % 4 === 0 ? "qr" : "whatsapp-status" } : undefined,
  })),
};

async function main() {
  console.log(`Seeding demo businesses into ${host}…`);
  for (const p of [sarah, chinedu]) {
    const { org } = await seed(p);
    console.log(`  ✓ ${p.business} → /${org.slug}/today  (sign in as ${p.email})`);
  }
  if (!process.env.DEMO_PASSWORD) console.log(`Password for both demo accounts: ${password}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
