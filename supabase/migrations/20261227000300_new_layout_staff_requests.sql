-- New Layout #13: Staff requests (ask director / approve away / keep / undo / refuse)
-- NEVER holds a password.

create table if not exists public.staff_requests (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id),
  action text not null check (action in ('add', 'set_roles', 'deactivate', 'activate')),
  target_staff_id uuid null references public.staff(id),
  full_name text not null,
  username text not null,
  roles text[] not null,
  status text not null check (status in ('waiting', 'approved_away', 'approved', 'refused', 'kept', 'undone')),
  asked_by uuid not null references public.staff(id),
  asked_at timestamptz not null default now(),
  decided_by uuid null references public.staff(id),
  decided_at timestamptz null,
  decision_reason text null,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null
);

create index if not exists staff_requests_clinic_seq_idx
  on public.staff_requests (clinic_id, seq);

create index if not exists staff_requests_clinic_asked_idx
  on public.staff_requests (clinic_id, asked_at);

create index if not exists staff_requests_clinic_status_idx
  on public.staff_requests (clinic_id, status);

alter table public.staff_requests enable row level security;

drop policy if exists staff_requests_select_clinic on public.staff_requests;
create policy staff_requests_select_clinic on public.staff_requests
  for select to authenticated
  using (clinic_id = public.current_active_staff_clinic_id());

revoke all on public.staff_requests from public, anon, authenticated;
grant select on public.staff_requests to authenticated;

-- Grant staff_request permissions
insert into public.role_permissions (role_code, action)
values
  ('accountant', 'staff_request.ask'),
  ('treasurer', 'staff_request.ask'),
  ('admin', 'staff_request.ask'),
  ('admin', 'staff_request.approve'),
  ('admin', 'staff_request.refuse'),
  ('admin', 'staff_request.keep'),
  ('admin', 'staff_request.undo')
on conflict do nothing;

-- Op: ask director to add/change a simple-role staff member (never holds a password!)
create or replace function public.op_staff_request_ask(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_action text;
  v_target_id uuid;
  v_full_name text;
  v_username text;
  v_roles text[];
  v_role text;
  v_now timestamptz := coalesce(p_created_at, now());
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'action', 'target_staff_id', 'full_name', 'username', 'roles'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_action := btrim(coalesce(p_payload->>'action', 'add'));
  v_target_id := nullif(btrim(coalesce(p_payload->>'target_staff_id', '')), '')::uuid;
  v_full_name := btrim(coalesce(p_payload->>'full_name', ''));
  v_username := lower(btrim(coalesce(p_payload->>'username', '')));

  if v_id is null
     or v_action not in ('add', 'set_roles', 'deactivate', 'activate')
     or v_full_name = ''
     or length(v_full_name) > 120
     or v_username = ''
     or length(v_username) > 40
     or jsonb_typeof(p_payload->'roles') <> 'array'
     or jsonb_array_length(p_payload->'roles') = 0
  then
    raise exception 'invalid_content';
  end if;

  select array_agg(distinct lower(btrim(x))) into v_roles
  from jsonb_array_elements_text(p_payload->'roles') as x
  where btrim(x) <> '';

  if v_roles is null or array_length(v_roles, 1) = 0 then
    raise exception 'invalid_content';
  end if;

  -- Only the four simple roles may be requested through this flow.
  foreach v_role in array v_roles loop
    if v_role not in ('cashier', 'pharmacist', 'storekeeper', 'viewer') then
      raise exception 'simple_roles_only';
    end if;
  end loop;

  if v_target_id is not null and not exists (
    select 1 from public.staff s where s.id = v_target_id and s.clinic_id = p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.staff_requests (
    id, clinic_id, action, target_staff_id, full_name, username, roles,
    status, asked_by, asked_at, created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_action, v_target_id, v_full_name, v_username, v_roles,
    'waiting', p_staff_id, v_now, p_staff_id, v_now, p_seq
  );
end;
$$;
revoke all on function public.op_staff_request_ask(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- Op: Director approves a waiting request (the requester then sees "<Name> can start" and generates OTP in a dialog)
create or replace function public.op_staff_request_approve(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_row public.staff_requests%rowtype;
begin
  perform public._assert_json_keys(p_payload, array['id']);
  v_id := (p_payload->>'id')::uuid;
  if v_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.staff_requests where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'waiting' then
    raise exception 'request_already_answered';
  end if;

  update public.staff_requests
  set status = 'approved',
      decided_by = p_staff_id,
      decided_at = coalesce(p_created_at, now()),
      seq = p_seq
  where id = v_id;
end;
$$;
revoke all on function public.op_staff_request_approve(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- Op: Director refuses a waiting request
create or replace function public.op_staff_request_refuse(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_reason text;
  v_row public.staff_requests%rowtype;
begin
  perform public._assert_json_keys(p_payload, array['id', 'reason']);
  v_id := (p_payload->>'id')::uuid;
  v_reason := nullif(btrim(coalesce(p_payload->>'reason', '')), '');
  if v_id is null then
    raise exception 'invalid_content';
  end if;
  if v_reason is not null and length(v_reason) > 240 then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.staff_requests where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'waiting' then
    raise exception 'request_already_answered';
  end if;

  update public.staff_requests
  set status = 'refused',
      decided_by = p_staff_id,
      decided_at = coalesce(p_created_at, now()),
      decision_reason = v_reason,
      seq = p_seq
  where id = v_id;
end;
$$;
revoke all on function public.op_staff_request_refuse(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- Op: Director keeps a person who was approved while away
create or replace function public.op_staff_request_keep(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_row public.staff_requests%rowtype;
begin
  perform public._assert_json_keys(p_payload, array['id']);
  v_id := (p_payload->>'id')::uuid;
  if v_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.staff_requests where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'approved_away' then
    raise exception 'request_already_answered';
  end if;

  update public.staff_requests
  set status = 'kept',
      decided_by = p_staff_id,
      decided_at = coalesce(p_created_at, now()),
      seq = p_seq
  where id = v_id;
end;
$$;
revoke all on function public.op_staff_request_keep(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- Op: Director undoes a person approved while away (switches login off; work already done stays!)
create or replace function public.op_staff_request_undo(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_reason text;
  v_row public.staff_requests%rowtype;
begin
  perform public._assert_json_keys(p_payload, array['id', 'reason']);
  v_id := (p_payload->>'id')::uuid;
  v_reason := nullif(btrim(coalesce(p_payload->>'reason', '')), '');
  if v_id is null then
    raise exception 'invalid_content';
  end if;
  if v_reason is not null and length(v_reason) > 240 then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.staff_requests where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'approved_away' then
    raise exception 'request_already_answered';
  end if;

  if v_row.target_staff_id is not null then
    update public.staff
    set active = false,
        seq = p_seq
    where id = v_row.target_staff_id and clinic_id = p_clinic_id;
  end if;

  update public.staff_requests
  set status = 'undone',
      decided_by = p_staff_id,
      decided_at = coalesce(p_created_at, now()),
      decision_reason = v_reason,
      seq = p_seq
  where id = v_id;
end;
$$;
revoke all on function public.op_staff_request_undo(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;
