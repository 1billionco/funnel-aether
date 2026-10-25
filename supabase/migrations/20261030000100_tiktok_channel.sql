-- TikTok drafts: a caption plus a short video script (Phase 2).
alter table public.drafts drop constraint if exists drafts_channel_check;
alter table public.drafts add constraint drafts_channel_check
  check (channel in ('linkedin', 'instagram', 'facebook', 'x', 'tiktok', 'email', 'whatsapp', 'web'));
