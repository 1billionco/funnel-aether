/**
 * Privacy notice: a DRAFT for legal review (CLAUDE.md: never invent legal text).
 * Facts come from docs/PRIVACY_NOTES.md; anything we can't know is a [placeholder].
 */
export const PRIVACY_UPDATED = "Draft, October 2026";

export const PRIVACY_MD = `<!-- DRAFT: needs review -->
## Who we are

Funnel Aether is run by [legal entity name], [registered address] ("we", "us"). Contact: [privacy contact email]. [ICO registration number, once registered.]

## Two roles, depending on whose data it is

- **Your account:** for your account, your business profile and how you use Funnel Aether, we are the data **controller**.
- **Your leads:** for the leads your business collects through our forms, imports or manual entry, **your business is the controller** and we process that data on your behalf as a **processor**. The data processing terms are in our Terms.

## What we collect

- **Account:** your name, email address and how you sign in.
- **Business profile:** business name, country, time zone, and the business address used in email footers.
- **Brand content:** your answers to the brand questionnaire, documents and samples you upload or paste, and the drafts we create and you edit.
- **Leads (as a processor):** what people enter in your forms (such as name, email, phone and message), whether they agreed to marketing, with the exact wording and time, and their activity with your emails.
- **Usage:** first-party events about how the product is used, for example "draft approved", and feedback you send us.
- **Billing:** your plan and the reference numbers from our payment providers. We never see or store card or bank details; Stripe and Paystack hold those.
- **Security:** a salted hash of your IP address for rate limiting. We don't store raw IP addresses.

## Why we use it, and our lawful basis (UK GDPR and the Nigeria Data Protection Act 2023)

- **To provide the service** (account, business profile, brand content, billing): contract.
- **To run and improve the beta** (usage events, feedback): legitimate interests. We don't use third-party advertising trackers.
- **To keep the service secure** (hashed IP, rate limits): legitimate interests.
- **Product analytics with PostHog:** your consent, which you can withdraw at any time.

## AI processing

To write drafts in your brand's voice we send your brand content and the brief you write to our AI provider. We don't send your lead lists to AI models. Uploaded documents are turned into embeddings so we can find relevant examples. Every AI output is a draft for you to review; nothing is published or sent without your approval.

## Who we share data with (sub-processors)

- **Supabase:** database, sign-in and file storage. London (UK).
- **Netlify:** hosting and server functions. [Region to confirm.]
- **Anthropic:** AI drafting. United States.
- **Voyage AI:** embeddings for brand samples. United States.
- **Resend:** email delivery. United States.
- **PostHog:** product analytics, only with your consent. EU.
- **Stripe** (UK) and **Paystack** (Nigeria): payments. They are independent controllers for card and bank data.
- **Sentry:** error monitoring, if enabled. [Region to confirm.]

Where data leaves the UK or Nigeria, we rely on [transfer mechanism to confirm, e.g. the UK International Data Transfer Agreement or addendum, and the NDPA's transfer provisions].

## Where your data is stored

Our database is in London. **Known gap:** data about Nigerian businesses and their leads is also stored in the UK for now. Storing it in Nigeria is planned for later.

## How long we keep it

[Retention periods to confirm.] We keep account data while your account is open. We plan to remove the content (drafts and brand embeddings) of free accounts that haven't been used for 60 days, after an email warning, while keeping the account itself. Paid accounts are not pruned. When a business is deleted, its data and files are erased after 30 days; we keep only anonymous records of AI usage costs.

## Your rights

You can ask to access, correct, delete or export your data, to restrict or object to how we use it, and to withdraw consent at any time. A business's owner can download all its data and delete the business themselves in Settings → Data & privacy; a deleted business is erased after 30 days. For anything else, email [privacy contact email]. If your request is about a lead's data, we'll pass it to the business that collected it.

You can complain to the Information Commissioner's Office (UK) or the Nigeria Data Protection Commission.

## Cookies

- **Essential cookies (always on):** keep you signed in, remember your light or dark theme and Lite mode, and remember your cookie choice.
- **Analytics cookies (PostHog):** load only if you choose "Accept analytics". You can change your mind at any time with the Cookies link at the bottom of every page.

## Changes

We'll update this notice as the product changes and tell you about significant changes by email.
`;
