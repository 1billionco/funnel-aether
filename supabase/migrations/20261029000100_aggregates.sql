-- Phase 1 performance: count in the database instead of pulling up to 10,000
-- rows into the app to count them in JavaScript.

-- Per-campaign totals for the campaigns list and builder. Security invoker:
-- RLS on sends and enrolments still applies, so members only count their own.
create index if not exists sends_campaign_idx on public.sends (campaign_id);

create or replace function public.campaign_stats(p_org uuid, p_ids uuid[])
returns table (campaign_id uuid, sent bigint, clicked bigint, bounced bigint, enrolled bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select c.id,
         coalesce(s.sent, 0), coalesce(s.clicked, 0), coalesce(s.bounced, 0),
         coalesce(e.enrolled, 0)
    from unnest(p_ids) as c(id)
    left join (
      select x.campaign_id,
             count(*) filter (where x.status in ('sent', 'delivered', 'bounced', 'complained')) as sent,
             count(*) filter (where x.clicked_at is not null) as clicked,
             count(*) filter (where x.status = 'bounced') as bounced
        from public.sends x
       where x.org_id = p_org and x.campaign_id = any (p_ids)
       group by x.campaign_id
    ) s on s.campaign_id = c.id
    left join (
      select y.campaign_id, count(*) as enrolled
        from public.campaign_enrollments y
       where y.org_id = p_org and y.campaign_id = any (p_ids)
       group by y.campaign_id
    ) e on e.campaign_id = c.id;
$$;
grant execute on function public.campaign_stats(uuid, uuid[]) to authenticated, service_role;
revoke execute on function public.campaign_stats(uuid, uuid[]) from anon, public;

-- Analytics breakdown now also returns the hot/warm/cold split for the period.
create or replace function public.org_lead_breakdown(p_org uuid, p_from timestamptz)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with l as (
    select l.id, l.source, l.created_at, l.status, l.score_band,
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
                from l group by origin order by count(*) desc limit 20) y), '[]'::jsonb),
    'bands', jsonb_build_object(
      'hot', (select count(*) from l where score_band = 'hot'),
      'warm', (select count(*) from l where score_band = 'warm'),
      'cold', (select count(*) from l where score_band = 'cold'))
  );
$$;
