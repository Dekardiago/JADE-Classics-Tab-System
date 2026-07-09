-- JADE Classics Tab Supabase storage
-- Run this in Supabase Dashboard > SQL Editor > New query > Run.

create table if not exists public.jade_app_state (
  id text primary key,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

-- Keep Row Level Security enabled/disabled as you prefer.
-- This app reads/writes from the server using the service role key, which bypasses RLS.
-- Do NOT put the service role key in browser/client-side JavaScript.
