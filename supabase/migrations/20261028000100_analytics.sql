-- M6: org analytics in one round trip, weekly summary archive, admin settings
-- for cost guardrails.

-- GBP per USD for the cost guardrail tiles. Null until Joshua sets it from a
-- current rate (we never invent one); tiles show USD until then.
alter table public.app_settings add column gbp_per_usd numeric(8, 4) check (gbp_per_usd > 0);

create table public.weekly_summaries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  week_start date not null,
  headline text not null check (char_length(headline) <= 600),
  metrics jsonb not null default '{}'::jsonb,
  previous jsonb not null default '{}'::jsonb,
  anomalies jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (org_id, week_start)
);
alter table public.weekly_summaries enable row level security;
create policy weekly_summaries_select on public.weekly_summaries for select to authenticated
  using (private.is_org_member(org_id));
revoke insert, update, delete on public.weekly_summaries from authenticated, anon;
revoke all on public.weekly_summaries from anon;

-- Totals for one business over [p_from, p_to). Runs as the caller, so RLS
-- applies: members only (the weekly job calls it with the service role).
create or replace function public.org_metrics(p_org uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'leads', (select count(*) from public.leads
               where org_id = p_org and created_at >= p_from and created_at < p_to),
    'hotLeads', (select count(*) from public.leads
                  where org_id = p_org and score_band = 'hot' and created_at >= p_from and created_at < p_to),
    'customers', (select count(distinct lead_id) from public.lead_events
                   where org_id = p_org and type = 'status_change' and payload->>'to' = 'customer'
                     and at >= p_from and at < p_to),
    'approved', (select count(*) from public.drafts
                  where org_id = p_org and approved_at >= p_from and approved_at < p_to),
    'posted', (select count(*) from public.drafts
                where org_id = p_org and posted_at >= p_from and posted_at < p_to),
    'emailsSent', (select count(*) from public.sends
                    where org_id = p_org and status in ('sent', 'delivered', 'bounced', 'complained')
                      and sent_at >= p_from and sent_at < p_to),
    'clicks', (select count(*) from public.sends
                where org_id = p_org and clicked_at >= p_from and clicked_at < p_to),
    'opens', (select count(*) from public.sends
               where org_id = p_org and opened_at >= p_from and opened_at < p_to),
    'unsubscribes', (select count(*) from public.lead_events
                      where org_id = p_org and type = 'unsubscribed' and at >= p_from and at < p_to),
    'bounces', (select count(*) from public.sends
                 where org_id = p_org and status = 'bounced' and sent_at >= p_from and sent_at < p_to)
  );
$$;
grant execute on function public.org_metrics(uuid, timestamptz, timestamptz) to authenticated, service_role;
revoke execute on function public.org_metrics(uuid, timestamptz, timestamptz) from anon, public;

-- Daily new leads by source, and simple attribution (where leads came from →
-- how many became customers), for the analytics page.
create or replace function public.org_lead_breakdown(p_org uuid, p_from timestamptz)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with l as (
    select l.id, l.source, l.created_at, l.status,
           coalesce(nullif(l.utm->>'utm_source', ''), nullif(l.utm->>'ref', ''),
                    case l.source when 'form' then coalesce(f.title, 'A form')
                                  when 'manual' then 'Added by you'
                                  else 'Imported' end) as origin
      from public.leads l
      left join public.forms f on f.id = l.form_id
     where l.org_id = p_org and l.created_at >= p_from
  )
  select jsonb_build_object(
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d, 'source', source, 'n', n) order by d)
        from (select (created_at at time zone 'utc')::date as d, source, count(*) as n
                from l group by 1, 2) x), '[]'::jsonb),
    'attribution', coalesce((
      select jsonb_agg(jsonb_build_object('origin', origin, 'leads', n, 'customers', c) order by n desc)
        from (select origin, count(*) as n, count(*) filter (where status = 'customer') as c
                from l group by origin order by count(*) desc limit 20) y), '[]'::jsonb)
  );
$$;
grant execute on function public.org_lead_breakdown(uuid, timestamptz) to authenticated, service_role;
revoke execute on function public.org_lead_breakdown(uuid, timestamptz) from anon, public;

-- Founder admin rollup (service role only): per-org first time and count of
-- each product event, weeks with any activity, and AI cost, since p_since.
create or replace function public.admin_rollup(p_since timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('org_id', org_id, 'name', name, 'first_at', first_at, 'n', n))
        from (select org_id, name, min(at) as first_at, count(*) as n
                from public.events
               where org_id is not null
               group by org_id, name) e), '[]'::jsonb),
    'activity', coalesce((
      select jsonb_agg(jsonb_build_object('org_id', org_id, 'week', week))
        from (select distinct org_id, date_trunc('week', at) as week
                from public.events
               where org_id is not null and at >= p_since) a), '[]'::jsonb),
    'cost', coalesce((
      select jsonb_agg(jsonb_build_object('org_id', org_id, 'usd', usd))
        from (select org_id, sum(est_cost_usd) as usd
                from public.usage_events
               where org_id is not null and at >= p_since
               group by org_id) c), '[]'::jsonb)
  );
$$;
revoke execute on function public.admin_rollup(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_rollup(timestamptz) to service_role;
