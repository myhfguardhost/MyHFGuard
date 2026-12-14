-- T1 (3 months) / T2 (6 months) study questionnaire: which patients have submitted it.
-- Run once in Supabase SQL Editor. Safe to run again.

create table if not exists public.questionnaire_responses (
  user_id uuid not null references auth.users (id) on delete cascade,
  stage text not null check (stage in ('T1', 'T2')),
  completed_at timestamptz not null default now(),
  primary key (user_id, stage)
);

alter table public.questionnaire_responses enable row level security;

-- Patients can see and add only their own rows. No update or delete for patients.
drop policy if exists "questionnaire_select_own" on public.questionnaire_responses;
create policy "questionnaire_select_own" on public.questionnaire_responses
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "questionnaire_insert_own" on public.questionnaire_responses;
create policy "questionnaire_insert_own" on public.questionnaire_responses
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

grant select, insert on public.questionnaire_responses to authenticated;
