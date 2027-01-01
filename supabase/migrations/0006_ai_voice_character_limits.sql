create table if not exists public.ai_voice_character_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  period_start date not null,
  characters_used integer not null default 0 check (characters_used >= 0),
  primary key (user_id, period_start)
);

alter table public.ai_voice_character_usage enable row level security;
revoke all on public.ai_voice_character_usage from public, anon, authenticated;
grant all on public.ai_voice_character_usage to service_role;

create or replace function public.consume_ai_voice_characters(
  p_user_id uuid,
  p_characters integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_period_start date := date_trunc('month', timezone('utc', now()))::date;
  v_reset_at timestamptz;
  v_used integer;
  v_allowed boolean := false;
begin
  if coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_user_id is null or p_characters is null or p_characters < 1 or p_characters > 25000 then
    raise exception 'invalid character usage request';
  end if;

  v_reset_at := (v_period_start + interval '1 month') at time zone 'UTC';
  insert into public.ai_voice_character_usage (user_id, period_start)
  values (p_user_id, v_period_start)
  on conflict (user_id, period_start) do nothing;

  update public.ai_voice_character_usage
  set characters_used = characters_used + p_characters
  where user_id = p_user_id
    and period_start = v_period_start
    and characters_used + p_characters <= 25000
  returning characters_used into v_used;

  if found then
    v_allowed := true;
  else
    select characters_used
    into v_used
    from public.ai_voice_character_usage
    where user_id = p_user_id
      and period_start = v_period_start;
  end if;

  return jsonb_build_object(
    'allowed', v_allowed,
    'periodStart', v_period_start,
    'usage', jsonb_build_object(
      'limit', 25000,
      'used', coalesce(v_used, 0),
      'remaining', greatest(0, 25000 - coalesce(v_used, 0)),
      'resetsAt', v_reset_at
    )
  );
end;
$$;

create or replace function public.get_ai_voice_character_usage(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_period_start date := date_trunc('month', timezone('utc', now()))::date;
  v_reset_at timestamptz;
  v_used integer := 0;
begin
  if coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_user_id is null then
    raise exception 'user is required';
  end if;

  v_reset_at := (v_period_start + interval '1 month') at time zone 'UTC';
  select characters_used
  into v_used
  from public.ai_voice_character_usage
  where user_id = p_user_id
    and period_start = v_period_start;

  return jsonb_build_object(
    'periodStart', v_period_start,
    'usage', jsonb_build_object(
      'limit', 25000,
      'used', coalesce(v_used, 0),
      'remaining', greatest(0, 25000 - coalesce(v_used, 0)),
      'resetsAt', v_reset_at
    )
  );
end;
$$;

create or replace function public.refund_ai_voice_characters(
  p_user_id uuid,
  p_period_start date,
  p_characters integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reset_at timestamptz;
  v_used integer := 0;
begin
  if coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_user_id is null or p_period_start is null or p_characters is null or p_characters < 1 then
    raise exception 'invalid character usage refund';
  end if;

  update public.ai_voice_character_usage
  set characters_used = greatest(0, characters_used - p_characters)
  where user_id = p_user_id
    and period_start = p_period_start
  returning characters_used into v_used;

  v_reset_at := (p_period_start + interval '1 month') at time zone 'UTC';
  return jsonb_build_object(
    'periodStart', p_period_start,
    'usage', jsonb_build_object(
      'limit', 25000,
      'used', coalesce(v_used, 0),
      'remaining', greatest(0, 25000 - coalesce(v_used, 0)),
      'resetsAt', v_reset_at
    )
  );
end;
$$;

revoke all on function public.consume_ai_voice_characters(uuid, integer) from public, anon, authenticated;
revoke all on function public.get_ai_voice_character_usage(uuid) from public, anon, authenticated;
revoke all on function public.refund_ai_voice_characters(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.consume_ai_voice_characters(uuid, integer) to service_role;
grant execute on function public.get_ai_voice_character_usage(uuid) to service_role;
grant execute on function public.refund_ai_voice_characters(uuid, date, integer) to service_role;
