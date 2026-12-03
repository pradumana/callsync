-- =============================================================
-- CallSync Database Schema
-- Run this in your Supabase SQL Editor
-- =============================================================

-- Enable UUID extension (already enabled in Supabase by default)
create extension if not exists "uuid-ossp";

-- =============================================================
-- CAMPAIGNS
-- =============================================================
create table if not exists campaigns (
  id            uuid primary key default uuid_generate_v4(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  campaign_name text not null,
  created_at    timestamptz not null default now()
);

-- RLS
alter table campaigns enable row level security;

create policy "Users can manage their own campaigns"
  on campaigns for all
  using  (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- =============================================================
-- CONTACTS
-- =============================================================
create table if not exists contacts (
  id               uuid primary key default uuid_generate_v4(),
  campaign_id      uuid not null references campaigns(id) on delete cascade,
  name             text not null,
  phone_number     text not null,
  original_remarks text,
  status           text not null default 'pending'
                     check (status in ('pending','in_progress','called','completed','skipped')),
  follow_up_at     timestamptz,
  locked_at        timestamptz,
  sort_order       integer not null default 0,
  created_at       timestamptz not null default now()
);

-- RLS (access via campaign ownership)
alter table contacts enable row level security;

create policy "Users can manage contacts in their campaigns"
  on contacts for all
  using (
    exists (
      select 1 from campaigns c
      where c.id = contacts.campaign_id
        and c.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from campaigns c
      where c.id = contacts.campaign_id
        and c.user_id = auth.uid()
    )
  );

-- =============================================================
-- CALL ATTEMPTS
-- =============================================================
create table if not exists call_attempts (
  id               uuid primary key default uuid_generate_v4(),
  contact_id       uuid not null references contacts(id) on delete cascade,
  agent_id         uuid references auth.users(id) on delete set null,
  attempt_number   integer not null,
  outcome          text not null default 'no_answer'
                     check (outcome in ('connected','no_answer','busy','wrong_number','callback','completed')),
  remarks          text,
  call_date        timestamptz not null default now(),
  duration_seconds integer,
  follow_up_at     timestamptz,
  created_at       timestamptz not null default now(),
  unique (contact_id, attempt_number)
);

-- RLS (access via contact → campaign → user)
alter table call_attempts enable row level security;

create policy "Users can manage call attempts for their contacts"
  on call_attempts for all
  using (
    exists (
      select 1
      from contacts ct
      join campaigns c on c.id = ct.campaign_id
      where ct.id = call_attempts.contact_id
        and c.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from contacts ct
      join campaigns c on c.id = ct.campaign_id
      where ct.id = call_attempts.contact_id
        and c.user_id = auth.uid()
    )
  );

-- =============================================================
-- Realtime (optional — enable if you want live sync)
-- =============================================================
-- Run these statements to enable realtime for each table:
-- alter publication supabase_realtime add table campaigns;
-- alter publication supabase_realtime add table contacts;
-- alter publication supabase_realtime add table call_attempts;

-- =============================================================
-- MIGRATION for EXISTING installations (run in Supabase SQL Editor)
-- =============================================================
-- These bring an already-deployed database up to the new schema.
-- The backend works with or without them: it falls back gracefully
-- when the agent_id column is missing, and enforces in_progress at
-- the application level.
--
-- 1. Allow the 'in_progress' contact status (agent claim lock):
--   alter table contacts drop constraint contacts_status_check;
--   alter table contacts add constraint contacts_status_check
--     check (status in ('pending','in_progress','called','completed','skipped'));
--
-- 2. Track when a contact was claimed so the 15-minute lock can expire even
--    across server restarts / serverless instances:
--   alter table contacts add column if not exists locked_at timestamptz;
--
-- 3. Stamp call attempts with the agent who made the call:
--   alter table call_attempts
--     add column if not exists agent_id uuid references auth.users(id) on delete set null;
