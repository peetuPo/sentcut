-- 0001_initial_schema.sql
-- Initial database schema with Row Level Security and plan protection.

create extension if not exists "pgcrypto";

-- Helper: auto-update updated_at column
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  plan text not null default 'free' check (plan in ('free', 'pro', 'studio')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.profiles enable row level security;

create policy "Users can read own profile"
  on public.profiles for select
  using (auth.uid() = id);

create policy "Users can insert own profile"
  on public.profiles for insert
  with check (auth.uid() = id and plan = 'free');

create policy "Users can update own profile"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Prevent authenticated users from modifying their own plan column
create or replace function public.prevent_profile_plan_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.plan is distinct from old.plan then
    if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
      raise exception 'plan cannot be modified by the user';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_prevent_plan_change on public.profiles;
create trigger trg_profiles_prevent_plan_change
  before update on public.profiles
  for each row execute function public.prevent_profile_plan_change();

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Automatically provision a profile row on user signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, plan)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''),
    'free'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- projects
-- ---------------------------------------------------------------------------
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Untitled project',
  script jsonb not null default '{"chat":{"title":"","type":"direct"},"people":[{"id":"me","name":"Me","isMe":true}],"timeline":[]}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  timeline jsonb not null default '{}'::jsonb,
  thumbnail_path text,
  schema_version integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_projects_user_updated
  on public.projects(user_id, updated_at desc);

alter table public.projects enable row level security;

create policy "Users can read own projects"
  on public.projects for select
  using (auth.uid() = user_id);

create policy "Users can create own projects"
  on public.projects for insert
  with check (auth.uid() = user_id);

create policy "Users can update own projects"
  on public.projects for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete own projects"
  on public.projects for delete
  using (auth.uid() = user_id);

drop trigger if exists trg_projects_updated_at on public.projects;
create trigger trg_projects_updated_at
  before update on public.projects
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- media
-- ---------------------------------------------------------------------------
create table if not exists public.media (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('background', 'music', 'sfx', 'image', 'voice')),
  name text not null,
  storage_path text not null unique,
  mime text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_media_user_kind
  on public.media(user_id, kind, created_at desc);

alter table public.media enable row level security;

create policy "Users can read own media"
  on public.media for select
  using (auth.uid() = user_id);

create policy "Users can create own media"
  on public.media for insert
  with check (auth.uid() = user_id);

create policy "Users can update own media"
  on public.media for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete own media"
  on public.media for delete
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- voice_clips
-- ---------------------------------------------------------------------------
create table if not exists public.voice_clips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  message_id text not null,
  hash text not null,
  storage_path text not null unique,
  duration_ms integer not null check (duration_ms >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, project_id, message_id, hash)
);

create index if not exists idx_voice_clips_project_message
  on public.voice_clips(project_id, message_id);

alter table public.voice_clips enable row level security;

create policy "Users can read own voice clips"
  on public.voice_clips for select
  using (auth.uid() = user_id);

create policy "Users can create own voice clips"
  on public.voice_clips for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.user_id = auth.uid()
    )
  );

create policy "Users can update own voice clips"
  on public.voice_clips for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete own voice clips"
  on public.voice_clips for delete
  using (auth.uid() = user_id);
