-- New Layout PR #12 review fixes (#2, #3, #4, #5):
-- #2: price_lists.server_entered_at — 3-day "Let them count" check always uses server arrival time.
-- #3: Single-use, owner-only, exact-match consumption of Director-approved staff requests.
-- #4: Accountant/Treasurer set_roles/deactivate/activate require ask/approve_away; reset_password logs notification;
--     staff.undone_by_director prevents non-Director reactivation.
-- #5: Atomic clinics.last_seq + staff + staff_requests in ONE DB transaction.

-- ---------------------------------------------------------------------------
-- #2: Server arrival timestamp on price_lists
-- ---------------------------------------------------------------------------
alter table public.price_lists
  add column if not exists server_entered_at timestamptz not null default now();

create or replace function public.op_price_list_enter(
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
  v_kind text;
  v_note text;
  v_items jsonb;
  v_item jsonb;
  v_type text;
  v_target_id uuid;
  v_new_price integer;
  v_old_price integer;
  v_name text;
  v_clean_items jsonb := '[]'::jsonb;
  v_active_office integer;
  v_server_now timestamptz := now();
  v_status text;
  v_first_only boolean := true;
begin
  perform public._assert_json_keys(p_payload, array['id', 'kind', 'items', 'note']);

  v_id := (p_payload->>'id')::uuid;
  v_kind := btrim(coalesce(p_payload->>'kind', 'prices'));
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_items := p_payload->'items';

  if v_id is null
     or v_kind not in ('prices', 'cash_receiver')
     or v_items is null
     or jsonb_typeof(v_items) <> 'array'
     or jsonb_array_length(v_items) = 0
     or jsonb_array_length(v_items) > 200
     or (v_note is not null and length(v_note) > 300)
  then
    raise exception 'invalid_content';
  end if;

  for v_item in select value from jsonb_array_elements(v_items)
  loop
    v_type := btrim(coalesce(v_item->>'target_type', ''));
    if v_type = 'service' then
      v_target_id := (v_item->>'target_id')::uuid;
      select s.name, s.price into v_name, v_old_price
      from public.services s
      where s.id = v_target_id and s.clinic_id = p_clinic_id;
      if not found then
        raise exception 'service_not_found';
      end if;
      if v_item->'new_price' is null or jsonb_typeof(v_item->'new_price') = 'null' then
        v_new_price := null;
      elsif jsonb_typeof(v_item->'new_price') <> 'number' or (v_item->'new_price')::text ~ '\.' then
        raise exception 'invalid_content';
      else
        v_new_price := (v_item->>'new_price')::integer;
      end if;
      if v_new_price is not null and (v_new_price < 0 or v_new_price > 99999999) then
        raise exception 'invalid_content';
      end if;
      if v_old_price is not null then
        v_first_only := false;
      end if;
      v_clean_items := v_clean_items || jsonb_build_array(jsonb_build_object(
        'target_type', 'service',
        'target_id', v_target_id,
        'name', v_name,
        'old_price', v_old_price,
        'new_price', v_new_price
      ));
    elsif v_type = 'product_unit' then
      v_target_id := (v_item->>'target_id')::uuid;
      select concat_ws(' ', p.name, p.strength) || ' (' || pu.name || ')', pu.selling_price
      into v_name, v_old_price
      from public.product_units pu
      join public.products p on p.id = pu.product_id
      where pu.id = v_target_id and pu.clinic_id = p_clinic_id;
      if not found then
        raise exception 'product_or_unit_not_found';
      end if;
      if v_item->'new_price' is null or jsonb_typeof(v_item->'new_price') = 'null' then
        v_new_price := null;
      elsif jsonb_typeof(v_item->'new_price') <> 'number' or (v_item->'new_price')::text ~ '\.' then
        raise exception 'invalid_content';
      else
        v_new_price := (v_item->>'new_price')::integer;
      end if;
      if v_new_price is not null and (v_new_price < 0 or v_new_price > 99999999) then
        raise exception 'invalid_content';
      end if;
      if v_old_price is not null then
        v_first_only := false;
      end if;
      v_clean_items := v_clean_items || jsonb_build_array(jsonb_build_object(
        'target_type', 'product_unit',
        'target_id', v_target_id,
        'name', v_name,
        'old_price', v_old_price,
        'new_price', v_new_price
      ));
    elsif v_type = 'cash_receiver' then
      v_first_only := false;
      v_clean_items := v_clean_items || jsonb_build_array(jsonb_build_object(
        'target_type', 'cash_receiver',
        'target_id', null,
        'name', coalesce(v_item->>'name', 'Cash handover'),
        'old_value', v_item->'old_value',
        'new_value', v_item->'new_value'
      ));
    else
      raise exception 'invalid_content';
    end if;
  end loop;

  v_active_office := public._count_active_office_people(p_clinic_id);

  if v_first_only and v_kind = 'prices' then
    v_status := 'confirmed';
    perform public._apply_price_list_items(p_clinic_id, p_seq, v_clean_items);
  elsif v_active_office <= 1 then
    v_status := 'one_person';
    perform public._apply_price_list_items(p_clinic_id, p_seq, v_clean_items);
  else
    v_status := 'waiting';
  end if;

  -- Always use server arrival time for entered_at / server_entered_at so a backdated
  -- client clock can never bypass the 3-day waiting period.
  insert into public.price_lists (
    id, clinic_id, kind, status, items, note,
    entered_by, entered_at, server_entered_at, decided_by, decided_at,
    created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_kind, v_status, v_clean_items, v_note,
    p_staff_id, v_server_now, v_server_now,
    case when v_status = 'waiting' then null else p_staff_id end,
    case when v_status = 'waiting' then null else v_server_now end,
    p_staff_id, coalesce(p_created_at, v_server_now), p_seq
  );
end;
$$;
revoke all on function public.op_price_list_enter(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

create or replace function public.op_price_list_let_count(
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
  v_row public.price_lists%rowtype;
  v_active_office integer;
begin
  perform public._assert_json_keys(p_payload, array['id']);
  v_id := (p_payload->>'id')::uuid;
  if v_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.price_lists where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'waiting' then
    raise exception 'already_decided';
  end if;
  if v_row.entered_by <> p_staff_id then
    raise exception 'not_owner';
  end if;

  v_active_office := public._count_active_office_people(p_clinic_id);
  -- Always check against the SERVER's own arrival time (server_entered_at), never client time.
  if v_active_office > 1 and (now() - v_row.server_entered_at) < interval '3 days' then
    raise exception 'too_early';
  end if;

  perform public._apply_price_list_items(p_clinic_id, p_seq, v_row.items);

  update public.price_lists
  set status = case when v_active_office <= 1 then 'one_person' else 'unconfirmed' end,
      decided_by = p_staff_id,
      decided_at = now(),
      seq = p_seq
  where id = v_id;
end;
$$;
revoke all on function public.op_price_list_let_count(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- #3, #4, #5: staff.undone_by_director, expanded staff_requests constraints, atomic RPCs
-- ---------------------------------------------------------------------------
alter table public.staff
  add column if not exists undone_by_director boolean not null default false;

alter table public.staff_requests
  drop constraint if exists staff_requests_action_check;
alter table public.staff_requests
  add constraint staff_requests_action_check
  check (action in ('add', 'set_roles', 'deactivate', 'activate', 'reset_password'));

alter table public.staff_requests
  drop constraint if exists staff_requests_status_check;
alter table public.staff_requests
  add constraint staff_requests_status_check
  check (status in ('waiting', 'approved_away', 'approved', 'refused', 'kept', 'undone', 'used', 'done'));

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
        undone_by_director = true,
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

-- Helper to sort and deduplicate role arrays for exact comparison
create or replace function public._sorted_roles(p_roles text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct lower(btrim(r)) order by lower(btrim(r))), '{}'::text[])
  from unnest(coalesce(p_roles, '{}'::text[])) as r
  where btrim(r) <> '';
$$;
revoke all on function public._sorted_roles(text[]) from public, anon, authenticated;

-- Atomic create staff + consume request_id OR insert approved_away request
create or replace function public.admin_create_staff_with_request(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_user_id uuid,
  p_full_name text,
  p_username text,
  p_roles text[],
  p_must_change_password boolean default true,
  p_approve_away boolean default false,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_staff public.staff%rowtype;
  v_req public.staff_requests%rowtype;
  v_op_id uuid := extensions.gen_random_uuid();
  v_clean_name text := btrim(coalesce(p_full_name, ''));
  v_clean_username text := lower(btrim(coalesce(p_username, '')));
  v_clean_roles text[] := public._sorted_roles(p_roles);
  v_now timestamptz := now();
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  if not found then
    raise exception 'clinic_not_found';
  end if;

  if p_request_id is not null then
    select * into v_req
    from public.staff_requests
    where id = p_request_id
    for update;

    if not found or v_req.clinic_id <> p_clinic_id then
      raise exception 'request_not_found';
    end if;
    if v_req.status <> 'approved' then
      raise exception 'request_already_answered';
    end if;
    if v_req.action <> 'add' then
      raise exception 'request_mismatch';
    end if;
    if v_req.asked_by <> p_actor_staff_id then
      raise exception 'request_wrong_owner';
    end if;
    if lower(btrim(v_req.username)) <> v_clean_username
       or btrim(v_req.full_name) <> v_clean_name
       or public._sorted_roles(v_req.roles) <> v_clean_roles
    then
      raise exception 'request_mismatch';
    end if;
  end if;

  update public.clinics
  set last_seq = v_new_seq
  where id = p_clinic_id;

  insert into public.staff (
    clinic_id, user_id, full_name, username, roles,
    active, must_change_password, undone_by_director, created_by, seq
  )
  values (
    p_clinic_id, p_user_id, v_clean_name, v_clean_username, v_clean_roles,
    true, coalesce(p_must_change_password, true), false, p_actor_staff_id, v_new_seq
  )
  returning * into v_staff;

  if p_request_id is not null then
    update public.staff_requests
    set status = 'used',
        target_staff_id = v_staff.id,
        seq = v_new_seq
    where id = p_request_id;
  elsif p_approve_away then
    insert into public.staff_requests (
      id, clinic_id, action, target_staff_id, full_name, username, roles,
      status, asked_by, asked_at, created_by, created_at, seq
    )
    values (
      extensions.gen_random_uuid(), p_clinic_id, 'add', v_staff.id,
      v_clean_name, v_clean_username, v_clean_roles,
      'approved_away', p_actor_staff_id, v_now, p_actor_staff_id, v_now, v_new_seq
    );
  end if;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'roles', v_staff.roles,
    'approve_away', p_approve_away,
    'request_id', p_request_id
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.create', v_content, p_actor_staff_id, null, v_now,
    v_new_seq, 'ok', null, v_res
  );

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;
revoke all on function public.admin_create_staff_with_request(uuid, uuid, uuid, text, text, text[], boolean, boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_create_staff_with_request(uuid, uuid, uuid, text, text, text[], boolean, boolean, uuid) to service_role;

-- Atomic set roles + request handling
create or replace function public.admin_set_staff_roles_with_request(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_roles text[],
  p_approve_away boolean default false,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_staff public.staff%rowtype;
  v_req public.staff_requests%rowtype;
  v_op_id uuid := extensions.gen_random_uuid();
  v_clean_roles text[] := public._sorted_roles(p_roles);
  v_now timestamptz := now();
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  if not found then
    raise exception 'clinic_not_found';
  end if;

  if p_request_id is not null then
    select * into v_req from public.staff_requests where id = p_request_id for update;
    if not found or v_req.clinic_id <> p_clinic_id then
      raise exception 'request_not_found';
    end if;
    if v_req.status <> 'approved' then
      raise exception 'request_already_answered';
    end if;
    if v_req.action <> 'set_roles' or v_req.target_staff_id <> p_staff_id or public._sorted_roles(v_req.roles) <> v_clean_roles then
      raise exception 'request_mismatch';
    end if;
    if v_req.asked_by <> p_actor_staff_id then
      raise exception 'request_wrong_owner';
    end if;
  end if;

  update public.clinics set last_seq = v_new_seq where id = p_clinic_id;

  update public.staff
  set roles = v_clean_roles,
      seq = v_new_seq
  where id = p_staff_id and clinic_id = p_clinic_id
  returning * into v_staff;

  if not found then
    raise exception 'staff_not_found';
  end if;

  if p_request_id is not null then
    update public.staff_requests set status = 'used', seq = v_new_seq where id = p_request_id;
  elsif p_approve_away then
    insert into public.staff_requests (
      id, clinic_id, action, target_staff_id, full_name, username, roles,
      status, asked_by, asked_at, created_by, created_at, seq
    )
    values (
      extensions.gen_random_uuid(), p_clinic_id, 'set_roles', v_staff.id,
      v_staff.full_name, v_staff.username, v_clean_roles,
      'approved_away', p_actor_staff_id, v_now, p_actor_staff_id, v_now, v_new_seq
    );
  end if;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'roles', v_staff.roles,
    'approve_away', p_approve_away,
    'request_id', p_request_id
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.set_roles', v_content, p_actor_staff_id, null, v_now,
    v_new_seq, 'ok', null, v_res
  );

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;
revoke all on function public.admin_set_staff_roles_with_request(uuid, uuid, uuid, text[], boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_set_staff_roles_with_request(uuid, uuid, uuid, text[], boolean, uuid) to service_role;

-- Atomic deactivate + request handling
create or replace function public.admin_set_staff_active_with_request(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_active boolean,
  p_approve_away boolean default false,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_staff public.staff%rowtype;
  v_req public.staff_requests%rowtype;
  v_op_id uuid := extensions.gen_random_uuid();
  v_now timestamptz := now();
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  if not found then
    raise exception 'clinic_not_found';
  end if;

  if p_request_id is not null then
    select * into v_req from public.staff_requests where id = p_request_id for update;
    if not found or v_req.clinic_id <> p_clinic_id then
      raise exception 'request_not_found';
    end if;
    if v_req.status <> 'approved' then
      raise exception 'request_already_answered';
    end if;
    if v_req.action <> 'deactivate' or v_req.target_staff_id <> p_staff_id then
      raise exception 'request_mismatch';
    end if;
    if v_req.asked_by <> p_actor_staff_id then
      raise exception 'request_wrong_owner';
    end if;
  end if;

  update public.clinics set last_seq = v_new_seq where id = p_clinic_id;

  update public.staff
  set active = p_active,
      seq = v_new_seq
  where id = p_staff_id and clinic_id = p_clinic_id
  returning * into v_staff;

  if not found then
    raise exception 'staff_not_found';
  end if;

  if p_request_id is not null then
    update public.staff_requests set status = 'used', seq = v_new_seq where id = p_request_id;
  elsif p_approve_away then
    insert into public.staff_requests (
      id, clinic_id, action, target_staff_id, full_name, username, roles,
      status, asked_by, asked_at, created_by, created_at, seq
    )
    values (
      extensions.gen_random_uuid(), p_clinic_id, 'deactivate', v_staff.id,
      v_staff.full_name, v_staff.username, v_staff.roles,
      'approved_away', p_actor_staff_id, v_now, p_actor_staff_id, v_now, v_new_seq
    );
  end if;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'active', p_active,
    'approve_away', p_approve_away,
    'request_id', p_request_id
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.set_active', v_content, p_actor_staff_id, null, v_now,
    v_new_seq, 'ok', null, v_res
  );

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;
revoke all on function public.admin_set_staff_active_with_request(uuid, uuid, uuid, boolean, boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_set_staff_active_with_request(uuid, uuid, uuid, boolean, boolean, uuid) to service_role;

-- Atomic activate + undone_by_director guard + request handling
create or replace function public.admin_activate_staff_with_request(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_must_change_password boolean default true,
  p_is_director boolean default true,
  p_approve_away boolean default false,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_target public.staff%rowtype;
  v_staff public.staff%rowtype;
  v_req public.staff_requests%rowtype;
  v_op_id uuid := extensions.gen_random_uuid();
  v_now timestamptz := now();
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  if not found then
    raise exception 'clinic_not_found';
  end if;

  select * into v_target
  from public.staff
  where id = p_staff_id and clinic_id = p_clinic_id
  for update;

  if not found then
    raise exception 'staff_not_found';
  end if;

  if not p_is_director and v_target.undone_by_director then
    raise exception 'director_only_reactivate';
  end if;

  if p_request_id is not null then
    select * into v_req from public.staff_requests where id = p_request_id for update;
    if not found or v_req.clinic_id <> p_clinic_id then
      raise exception 'request_not_found';
    end if;
    if v_req.status <> 'approved' then
      raise exception 'request_already_answered';
    end if;
    if v_req.action <> 'activate' or v_req.target_staff_id <> p_staff_id then
      raise exception 'request_mismatch';
    end if;
    if v_req.asked_by <> p_actor_staff_id then
      raise exception 'request_wrong_owner';
    end if;
  end if;

  update public.clinics set last_seq = v_new_seq where id = p_clinic_id;

  update public.staff
  set active = true,
      must_change_password = coalesce(p_must_change_password, true),
      undone_by_director = case when p_is_director then false else undone_by_director end,
      seq = v_new_seq
  where id = p_staff_id and clinic_id = p_clinic_id
  returning * into v_staff;

  if p_request_id is not null then
    update public.staff_requests set status = 'used', seq = v_new_seq where id = p_request_id;
  elsif p_approve_away then
    insert into public.staff_requests (
      id, clinic_id, action, target_staff_id, full_name, username, roles,
      status, asked_by, asked_at, created_by, created_at, seq
    )
    values (
      extensions.gen_random_uuid(), p_clinic_id, 'activate', v_staff.id,
      v_staff.full_name, v_staff.username, v_staff.roles,
      'approved_away', p_actor_staff_id, v_now, p_actor_staff_id, v_now, v_new_seq
    );
  end if;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'active', true,
    'approve_away', p_approve_away,
    'request_id', p_request_id
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.activate', v_content, p_actor_staff_id, null, v_now,
    v_new_seq, 'ok', null, v_res
  );

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;
revoke all on function public.admin_activate_staff_with_request(uuid, uuid, uuid, boolean, boolean, boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_activate_staff_with_request(uuid, uuid, uuid, boolean, boolean, boolean, uuid) to service_role;

-- Atomic password reset mark + notification row when done by Accountant/Treasurer
create or replace function public.admin_mark_staff_password_reset_with_request(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_must_change_password boolean default true,
  p_is_director boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_staff public.staff%rowtype;
  v_op_id uuid := extensions.gen_random_uuid();
  v_now timestamptz := now();
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  if not found then
    raise exception 'clinic_not_found';
  end if;

  update public.clinics set last_seq = v_new_seq where id = p_clinic_id;

  update public.staff
  set must_change_password = coalesce(p_must_change_password, true),
      seq = v_new_seq
  where id = p_staff_id and clinic_id = p_clinic_id
  returning * into v_staff;

  if not found then
    raise exception 'staff_not_found';
  end if;

  -- Record a synced trace so both Director and the affected person get a bell line
  if not p_is_director then
    insert into public.staff_requests (
      id, clinic_id, action, target_staff_id, full_name, username, roles,
      status, asked_by, asked_at, created_by, created_at, seq
    )
    values (
      extensions.gen_random_uuid(), p_clinic_id, 'reset_password', v_staff.id,
      v_staff.full_name, v_staff.username, v_staff.roles,
      'done', p_actor_staff_id, v_now, p_actor_staff_id, v_now, v_new_seq
    );
  end if;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'must_change_password', coalesce(p_must_change_password, true)
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.reset_password', v_content, p_actor_staff_id, null, v_now,
    v_new_seq, 'ok', null, v_res
  );

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;
revoke all on function public.admin_mark_staff_password_reset_with_request(uuid, uuid, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.admin_mark_staff_password_reset_with_request(uuid, uuid, uuid, boolean, boolean) to service_role;
