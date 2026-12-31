create or replace function public.prevent_profile_plan_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (
    new.plan is distinct from old.plan
    or new.stripe_customer_id is distinct from old.stripe_customer_id
    or new.stripe_subscription_id is distinct from old.stripe_subscription_id
    or new.subscription_status is distinct from old.subscription_status
    or new.subscription_current_period_end is distinct from old.subscription_current_period_end
  ) and coalesce(
    auth.role(),
    current_setting('request.jwt.claim.role', true),
    ''
  ) <> 'service_role' then
    raise exception 'billing fields cannot be modified by the user';
  end if;

  return new;
end;
$$;
