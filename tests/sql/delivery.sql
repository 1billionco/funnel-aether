-- Disposable empty test database only. Run after migrations and before fixture seeding.
begin;
do $$
declare
  org uuid; brand uuid; draft uuid; camp uuid; lead uuid;
  s public.sends; recovered public.sends;
begin
  insert into public.organizations(name,slug,market,currency) values ('QA','qa-sprint','UK','GBP') returning id into org;
  insert into public.brands(org_id,name) values(org,'QA') returning id into brand;
  insert into public.drafts(org_id,brand_id,type,channel,status) values(org,brand,'email','email','approved') returning id into draft;
  insert into public.campaigns(org_id,brand_id,name,status) values(org,brand,'QA','active') returning id into camp;
  insert into public.campaign_steps(org_id,campaign_id,position,draft_id) values(org,camp,1,draft);
  insert into public.leads(org_id,email,source,email_marketing_consent,consent_at,consent_text)
   values(org,'qa@example.test','manual',true,now(),'I agree to email') returning id into lead;
  insert into public.campaign_enrollments(org_id,campaign_id,lead_id,next_send_at) values(org,camp,lead,now());
  assert not exists(select 1 from public.claim_due_sends(1,'{"strict":true,"free:UK":0}'));
  select * into strict s from public.claim_delivery_batch(1,'{"strict":true,"free:UK":100}');
  assert public.send_allowed(s.id,s.lease_until,'qa@example.test');
  assert not public.send_allowed(s.id,s.lease_until,'other@example.test');
  assert not exists(select 1 from public.claim_due_sends(1));
  update public.app_settings set email_sending_paused=true where id;
  assert public.send_allowed(s.id,s.lease_until,'qa@example.test') is null;
  update public.app_settings set email_sending_paused=false where id;
  update public.organizations set email_paused_at=now() where id=org;
  assert public.send_allowed(s.id,s.lease_until,'qa@example.test') is null;
  update public.sends set lease_until=now()-interval '1 minute' where id=s.id;
  assert not exists(select 1 from public.claim_due_sends(1));
  update public.organizations set email_paused_at=null where id=org;
  select * into strict recovered from public.claim_due_sends(1);
  assert s.id=recovered.id;
  assert (public.unsubscribe_lead((select unsubscribe_token from public.leads where id=lead))->>'changed')::boolean;
  assert not (public.unsubscribe_lead((select unsubscribe_token from public.leads where id=lead))->>'changed')::boolean;
  assert (select count(*) from public.lead_events where lead_id=lead and type='unsubscribed')=1;
  assert not public.send_allowed(s.id,recovered.lease_until,'qa@example.test');
  update public.sends set status='sent',provider_message_id='test-id' where id=s.id;
  perform public.apply_delivery_event('evt','test-id','email.complained',false,'');
  perform public.apply_delivery_event('evt','test-id','email.complained',false,'');
  perform public.apply_delivery_event('del','test-id','email.delivered',false,'');
  assert (select count(*) from public.lead_events where lead_id=lead and type='complained')=1;
  assert (select status from public.sends where id=s.id)='complained';
  assert not has_function_privilege('authenticated','public.send_allowed(uuid,timestamptz,text)','execute');
  assert not has_function_privilege('authenticated','public.apply_delivery_event(text,text,text,boolean,text)','execute');
  assert not has_function_privilege('authenticated','public.claim_delivery_batch(integer,jsonb)','execute');
  assert not has_function_privilege('anon','public.claim_due_sends(integer,jsonb)','execute');
end $$;
insert into auth.users(id,email) values
('10000000-0000-4000-8000-000000000001','member@example.test'),
('10000000-0000-4000-8000-000000000002','outsider@example.test');
insert into public.memberships(org_id,user_id,role)
select id,'10000000-0000-4000-8000-000000000001','owner' from public.organizations where slug='qa-sprint';
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
do $$ begin
 assert (select count(*) from public.leads)=1;
 assert (select count(*) from public.sends)=1;
 assert (select count(*) from public.profiles)=1;
end $$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
do $$ begin
 assert not exists(select 1 from public.leads);
 assert not exists(select 1 from public.organizations);
 assert not exists(select 1 from public.sends);
 assert (select count(*) from public.profiles)=1;
end $$;
rollback;
