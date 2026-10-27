-- M8 waitlist (spec §2.11): people asking for beta access from the marketing site.
-- Written only by the server (rate-limited, honeypot); read only in the founder admin.
create table public.waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null check (char_length(email) <= 320 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  market public.market,
  business_name text check (char_length(business_name) <= 120),
  -- What they agreed to, word for word, and when (spec §9: consent records).
  consent_text text not null check (char_length(consent_text) <= 500),
  ip_hash text check (char_length(ip_hash) <= 128),
  created_at timestamptz not null default now(),
  invited_at timestamptz
);
create unique index waitlist_email_idx on public.waitlist (lower(email));

alter table public.waitlist enable row level security;
revoke all on public.waitlist from anon, authenticated;
