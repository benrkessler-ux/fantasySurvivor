-- Tribal Draft database setup.
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run again: it only creates things that don't exist yet.

-- ============ PROFILES (one per account; email stays private in auth.users) ============
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  tribe_name  text,
  buff_color  text not null default '#FF6A2B',
  photo_url   text,
  reminders   jsonb not null default '{"lock": true, "bid": true, "results": true, "out": false}'::jsonb,
  created_at  timestamptz not null default now()
);
alter table public.profiles add column if not exists reminders jsonb not null default '{"lock": true, "bid": true, "results": true, "out": false}'::jsonb;
alter table public.profiles enable row level security;

drop policy if exists "profiles readable by signed-in users" on public.profiles;
create policy "profiles readable by signed-in users" on public.profiles
  for select to authenticated using (true);
drop policy if exists "users insert own profile" on public.profiles;
create policy "users insert own profile" on public.profiles
  for insert to authenticated with check (id = auth.uid());
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Create a profile automatically when someone signs up
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============ LEAGUES ============
create table if not exists public.leagues (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 60),
  is_public    boolean not null default false,
  invite_code  text not null unique default upper(substr(md5(random()::text), 1, 8)),
  season       int not null default 52,
  max_members  int not null default 2,
  scoring      jsonb not null default '{}'::jsonb,   -- {"vals": {...}, "custom": [...]}
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);
alter table public.leagues enable row level security;

create table if not exists public.league_members (
  league_id  uuid references public.leagues (id) on delete cascade,
  user_id    uuid references public.profiles (id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (league_id, user_id)
);
alter table public.league_members enable row level security;

create or replace function public.is_member(l uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from league_members where league_id = l and user_id = auth.uid());
$$;

drop policy if exists "see public leagues and your own" on public.leagues;
create policy "see public leagues and your own" on public.leagues
  for select to authenticated using (is_public or public.is_member(id));

drop policy if exists "see members of your leagues and public ones" on public.league_members;
create policy "see members of your leagues and public ones" on public.league_members
  for select to authenticated using (
    public.is_member(league_id) or exists (select 1 from leagues where leagues.id = league_id and leagues.is_public));

drop policy if exists "leave a league" on public.league_members;
create policy "leave a league" on public.league_members
  for delete to authenticated using (user_id = auth.uid());

-- Create a league and join it
create or replace function public.create_league(p_name text, p_public boolean)
returns public.leagues language plpgsql security definer set search_path = public as $$
declare l leagues;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into leagues (name, is_public, created_by) values (p_name, coalesce(p_public, false), auth.uid()) returning * into l;
  insert into league_members (league_id, user_id) values (l.id, auth.uid());
  return l;
end $$;

-- Join by invite code (private) or by id (public); respects the 2-player limit
create or replace function public.join_league(p_code text default null, p_league uuid default null)
returns public.leagues language plpgsql security definer set search_path = public as $$
declare l leagues; n int;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_code is not null then
    select * into l from leagues where invite_code = upper(p_code);
  else
    select * into l from leagues where id = p_league and is_public;
  end if;
  if l.id is null then raise exception 'League not found'; end if;
  if exists (select 1 from league_members where league_id = l.id and user_id = auth.uid()) then return l; end if;
  select count(*) into n from league_members where league_id = l.id;
  if n >= l.max_members then raise exception 'This league is full'; end if;
  insert into league_members (league_id, user_id) values (l.id, auth.uid());
  return l;
end $$;

-- ============ SCORING CHANGES (both players must agree) ============
create table if not exists public.rule_proposals (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references public.leagues (id) on delete cascade,
  proposed_by  uuid references public.profiles (id) on delete set null,
  changes      jsonb not null,           -- full scoring object to adopt
  summary      text not null,
  status       text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  decided_by   uuid references public.profiles (id),
  decided_at   timestamptz,
  created_at   timestamptz not null default now()
);
alter table public.rule_proposals enable row level security;

drop policy if exists "members see proposals" on public.rule_proposals;
create policy "members see proposals" on public.rule_proposals
  for select to authenticated using (public.is_member(league_id));
drop policy if exists "members propose" on public.rule_proposals;
create policy "members propose" on public.rule_proposals
  for insert to authenticated with check (public.is_member(league_id) and proposed_by = auth.uid());

-- The other player accepts or declines. A league with one member can apply its own changes.
create or replace function public.decide_proposal(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare pr rule_proposals; n int;
begin
  select * into pr from rule_proposals where id = p_id;
  if pr.id is null or pr.status <> 'pending' then raise exception 'Nothing to decide'; end if;
  if not exists (select 1 from league_members where league_id = pr.league_id and user_id = auth.uid()) then raise exception 'Not your league'; end if;
  select count(*) into n from league_members where league_id = pr.league_id;
  if pr.proposed_by = auth.uid() and n > 1 then raise exception 'Your rival has to decide'; end if;
  update rule_proposals set status = case when p_accept then 'accepted' else 'declined' end,
         decided_by = auth.uid(), decided_at = now() where id = p_id;
  if p_accept then update leagues set scoring = pr.changes where id = pr.league_id; end if;
end $$;

-- ============ PHOTOS ============
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true) on conflict (id) do nothing;
drop policy if exists "anyone can view avatars" on storage.objects;
create policy "anyone can view avatars" on storage.objects for select using (bucket_id = 'avatars');
drop policy if exists "users upload own avatar" on storage.objects;
create policy "users upload own avatar" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "users replace own avatar" on storage.objects;
create policy "users replace own avatar" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
