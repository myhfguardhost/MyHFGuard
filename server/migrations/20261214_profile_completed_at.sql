-- The day each patient first submitted Personal Information.
-- Used to time the T1 (3 months) and T2 (6 months) questionnaires.
-- profiles.created_at is not enough: an empty profile row is made when the admin
-- creates the account, which can be days or weeks before the patient fills it in.
-- Run once in Supabase SQL Editor. Safe to run again.

alter table public.profiles
  add column if not exists profile_completed_at timestamptz;

-- Profiles already submitted before this column existed: the real day is not known,
-- so use the day the row was created (the closest record available).
update public.profiles
set profile_completed_at = created_at
where profile_completed = true
  and profile_completed_at is null;

-- From now on the database sets the date itself, the first time profile_completed
-- becomes true, from the app, the website or the admin page. Nobody can change it later.
create or replace function public.myhfguard_set_profile_completed_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and old.profile_completed_at is not null then
    new.profile_completed_at := old.profile_completed_at;
  elsif coalesce(new.profile_completed, false) then
    new.profile_completed_at := now();
  else
    new.profile_completed_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists myhfguard_set_profile_completed_at on public.profiles;
create trigger myhfguard_set_profile_completed_at
  before insert or update on public.profiles
  for each row execute function public.myhfguard_set_profile_completed_at();
