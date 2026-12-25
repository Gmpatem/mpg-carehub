-- Stage 3 Step 2: Server additions
-- 1. Nullable services.price + op_service_save
-- 2. device.manage permission + unique case-insensitive device names + update_device RPC
-- 3. staff activate & set_name RPCs, set_active restricted to active = false
-- 4. pull_changes optional p_device_id updating devices.last_seen if older than 5 minutes

-- 1. Allow unpriced services
alter table public.services
  alter column price drop not null;

alter table public.services
  drop constraint if exists services_price_check,
  add constraint services_price_check check (price is null or price >= 0);

create or replace function public.op_service_save(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text;
  v_category text;
  v_price integer;
  v_active boolean;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'name', 'category', 'price', 'active'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_name := btrim(coalesce(p_payload->>'name', ''));
  v_category := btrim(coalesce(p_payload->>'category', ''));

  if (p_payload->'price') is null or jsonb_typeof(p_payload->'price') = 'null' then
    v_price := null;
  elsif jsonb_typeof(p_payload->'price') <> 'number' or (p_payload->'price')::text ~ '\.' then
    raise exception 'invalid_content';
  else
    v_price := (p_payload->>'price')::integer;
  end if;

  v_active := coalesce((p_payload->>'active')::boolean, true);

  if v_id is null
     or v_name = ''
     or length(v_name) > 200
     or v_category not in ('consultation', 'lab', 'procedure', 'room', 'other')
     or (v_price is not null and v_price < 0)
  then
    raise exception 'invalid_content';
  end if;

  if exists (
    select 1 from public.services s where s.id = v_id and s.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.services (
    id, clinic_id, name, category, price, active, created_by, seq
  )
  values (
    v_id, p_clinic_id, v_name, v_category, v_price, v_active, p_staff_id, p_seq
  )
  on conflict (id) do update
  set name = excluded.name,
      category = excluded.category,
      price = excluded.price,
      active = excluded.active,
      seq = p_seq
  where public.services.clinic_id = p_clinic_id;
end;
$$;

revoke all on function public.op_service_save(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

-- 2. device.manage permission, case-insensitive unique device labels, update_device
insert into public.role_permissions (role_code, action)
values ('admin', 'device.manage')
on conflict do nothing;

create unique index if not exists devices_clinic_lower_label_uidx
  on public.devices (clinic_id, lower(btrim(label)));

create or replace function public.update_device(
  p_hospital_code text,
  p_device_id uuid,
  p_label text,
  p_department text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ctx record;
  v_label text;
  v_dept text;
  v_new_seq bigint;
  v_device public.devices%rowtype;
begin
  select * into v_ctx from public._require_active_clinic_staff(p_hospital_code);

  if not public._staff_can(v_ctx.staff_id, 'device.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_label := btrim(coalesce(p_label, ''));
  v_dept := btrim(coalesce(p_department, ''));
  if p_device_id is null or v_label = '' or length(v_label) > 80 then
    raise exception 'invalid_device_label';
  end if;
  if v_dept not in ('cashier', 'pharmacy', 'store', 'office') then
    raise exception 'invalid_device_department';
  end if;

  select last_seq + 1
  into v_new_seq
  from public.clinics
  where id = v_ctx.clinic_id
  for update;

  if not exists (
    select 1 from public.devices d
    where d.id = p_device_id and d.clinic_id = v_ctx.clinic_id
  ) then
    raise exception 'unknown_device';
  end if;

  if exists (
    select 1 from public.devices d
    where d.clinic_id = v_ctx.clinic_id
      and d.id <> p_device_id
      and lower(btrim(d.label)) = lower(v_label)
  ) then
    raise exception 'device_name_in_use';
  end if;

  update public.clinics
  set last_seq = v_new_seq
  where id = v_ctx.clinic_id;

  -- Does NOT modify last_seen
  update public.devices
  set label = v_label,
      department = v_dept,
      seq = v_new_seq
  where id = p_device_id
    and clinic_id = v_ctx.clinic_id
  returning * into v_device;

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || v_ctx.clinic_id::text,
    true
  );

  return to_jsonb(v_device);
end;
$$;

revoke all on function public.update_device(text, uuid, text, text) from public, anon;
grant execute on function public.update_device(text, uuid, text, text) to authenticated;

-- 3. Staff activate & set_name, plus restrict admin_set_staff_active to false only
create or replace function public.admin_set_staff_active(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_active boolean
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
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  if p_active is distinct from false then
    raise exception 'use_activate_staff';
  end if;

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  update public.staff
  set active = false,
      seq = v_new_seq
  where id = p_staff_id
    and clinic_id = p_clinic_id
  returning * into v_staff;

  if not found then
    raise exception 'staff_not_found';
  end if;

  update public.clinics
  set last_seq = v_new_seq
  where id = p_clinic_id;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'roles', v_staff.roles,
    'active', v_staff.active
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.set_active', v_content, p_actor_staff_id, null, now(),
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

revoke all on function public.admin_set_staff_active(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_set_staff_active(uuid, uuid, uuid, boolean) to service_role;

create or replace function public.admin_activate_staff(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_must_change_password boolean default true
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
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  update public.staff
  set active = true,
      must_change_password = coalesce(p_must_change_password, true),
      seq = v_new_seq
  where id = p_staff_id
    and clinic_id = p_clinic_id
  returning * into v_staff;

  if not found then
    raise exception 'staff_not_found';
  end if;

  -- Revoke any prior sessions on other computers for this staff member
  delete from auth.sessions
  where user_id = v_staff.user_id;

  update public.clinics
  set last_seq = v_new_seq
  where id = p_clinic_id;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'roles', v_staff.roles,
    'active', v_staff.active,
    'must_change_password', v_staff.must_change_password
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.activate', v_content, p_actor_staff_id, null, now(),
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

revoke all on function public.admin_activate_staff(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_activate_staff(uuid, uuid, uuid, boolean) to service_role;

create or replace function public.admin_set_staff_name(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_full_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_new_seq bigint;
  v_staff public.staff%rowtype;
  v_op_id uuid := extensions.gen_random_uuid();
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  v_name := btrim(coalesce(p_full_name, ''));
  if v_name = '' or length(v_name) > 160 then
    raise exception 'invalid_full_name';
  end if;

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  update public.staff
  set full_name = v_name,
      seq = v_new_seq
  where id = p_staff_id
    and clinic_id = p_clinic_id
  returning * into v_staff;

  if not found then
    raise exception 'staff_not_found';
  end if;

  update public.clinics
  set last_seq = v_new_seq
  where id = p_clinic_id;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'full_name', v_staff.full_name
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.set_name', v_content, p_actor_staff_id, null, now(),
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

revoke all on function public.admin_set_staff_name(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_set_staff_name(uuid, uuid, uuid, text) to service_role;

-- 4. pull_changes with optional p_device_id updating last_seen (> 5 min old) with no new seq or broadcast signal
drop function if exists public.pull_changes(text, bigint, integer);

create or replace function public.pull_changes(
  p_hospital_code text,
  p_since_seq bigint default 0,
  p_limit integer default 1000,
  p_device_id uuid default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ctx record;
  v_clinic public.clinics%rowtype;
  v_limit integer;
  v_fetch_limit integer;
  v_count integer;
  v_min_seq bigint;
  v_cutoff_seq bigint;
  v_next_seq bigint;
  v_has_more boolean := false;
  v_changes jsonb;
begin
  select * into v_ctx from public._require_active_clinic_staff(p_hospital_code);

  if p_device_id is not null then
    update public.devices
    set last_seen = now()
    where id = p_device_id
      and clinic_id = v_ctx.clinic_id
      and last_seen < now() - interval '5 minutes';
  end if;

  select * into v_clinic
  from public.clinics
  where id = v_ctx.clinic_id;

  v_limit := greatest(1, least(coalesce(p_limit, 1000), 2000));
  v_fetch_limit := v_limit + 1;

  create temp table if not exists _pull_buf (
    tbl text not null,
    seq bigint not null,
    row_data jsonb not null
  ) on commit drop;
  truncate _pull_buf;

  insert into _pull_buf (tbl, seq, row_data)
  select tbl, seq, row_data from (
    (select 'clinics'::text as tbl, t.seq, to_jsonb(t) as row_data from public.clinics t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'staff'::text, t.seq, to_jsonb(t) from public.staff t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'devices'::text, t.seq, to_jsonb(t) from public.devices t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'patients'::text, t.seq, to_jsonb(t) from public.patients t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'visits'::text, t.seq, to_jsonb(t) from public.visits t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'services'::text, t.seq, to_jsonb(t) from public.services t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'products'::text, t.seq, to_jsonb(t) from public.products t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'product_units'::text, t.seq, to_jsonb(t) from public.product_units t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'product_barcodes'::text, t.seq, to_jsonb(t) from public.product_barcodes t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'bed_stays'::text, t.seq, to_jsonb(t) from public.bed_stays t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'bill_items'::text, t.seq, to_jsonb(t) from public.bill_items t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'cash_closings'::text, t.seq, to_jsonb(t) from public.cash_closings t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'payments'::text, t.seq, to_jsonb(t) from public.payments t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'batches'::text, t.seq, to_jsonb(t) from public.batches t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_documents'::text, t.seq, to_jsonb(t) from public.stock_documents t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'dispenses'::text, t.seq, to_jsonb(t) from public.dispenses t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_movements'::text, t.seq, to_jsonb(t) from public.stock_movements t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_levels'::text, t.seq, to_jsonb(t) from public.stock_levels t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'issues'::text, t.seq, to_jsonb(t) from public.issues t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
  ) combined
  order by seq asc
  limit v_fetch_limit;

  select count(*), min(seq) into v_count, v_min_seq from _pull_buf;

  if v_count = 0 then
    return jsonb_build_object(
      'data_version', v_clinic.data_version,
      'last_seq', v_clinic.last_seq,
      'next_seq', p_since_seq,
      'has_more', false,
      'server_time', now(),
      'changes', '[]'::jsonb
    );
  end if;

  if v_count <= v_limit then
    select coalesce(jsonb_agg(jsonb_build_object('table', b.tbl, 'seq', b.seq, 'row', b.row_data) order by b.seq asc), '[]'::jsonb),
           coalesce(max(b.seq), p_since_seq)
    into v_changes, v_next_seq
    from _pull_buf b;

    return jsonb_build_object(
      'data_version', v_clinic.data_version,
      'last_seq', v_clinic.last_seq,
      'next_seq', v_next_seq,
      'has_more', false,
      'server_time', now(),
      'changes', v_changes
    );
  end if;

  select b.seq into v_cutoff_seq
  from _pull_buf b
  order by b.seq asc
  offset v_limit
  limit 1;

  if v_cutoff_seq > v_min_seq then
    select coalesce(jsonb_agg(jsonb_build_object('table', b.tbl, 'seq', b.seq, 'row', b.row_data) order by b.seq asc), '[]'::jsonb),
           coalesce(max(b.seq), p_since_seq)
    into v_changes, v_next_seq
    from _pull_buf b
    where b.seq < v_cutoff_seq;

    v_has_more := true;
  else
    truncate _pull_buf;
    insert into _pull_buf (tbl, seq, row_data)
    select 'clinics', t.seq, to_jsonb(t) from public.clinics t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'staff', t.seq, to_jsonb(t) from public.staff t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'devices', t.seq, to_jsonb(t) from public.devices t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'patients', t.seq, to_jsonb(t) from public.patients t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'visits', t.seq, to_jsonb(t) from public.visits t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'services', t.seq, to_jsonb(t) from public.services t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'products', t.seq, to_jsonb(t) from public.products t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'product_units', t.seq, to_jsonb(t) from public.product_units t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'product_barcodes', t.seq, to_jsonb(t) from public.product_barcodes t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'bed_stays', t.seq, to_jsonb(t) from public.bed_stays t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'bill_items', t.seq, to_jsonb(t) from public.bill_items t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'cash_closings', t.seq, to_jsonb(t) from public.cash_closings t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'payments', t.seq, to_jsonb(t) from public.payments t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'batches', t.seq, to_jsonb(t) from public.batches t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_documents', t.seq, to_jsonb(t) from public.stock_documents t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'dispenses', t.seq, to_jsonb(t) from public.dispenses t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_movements', t.seq, to_jsonb(t) from public.stock_movements t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_levels', t.seq, to_jsonb(t) from public.stock_levels t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'issues', t.seq, to_jsonb(t) from public.issues t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq;

    select coalesce(jsonb_agg(jsonb_build_object('table', b.tbl, 'seq', b.seq, 'row', b.row_data)), '[]'::jsonb)
    into v_changes
    from _pull_buf b;

    v_next_seq := v_cutoff_seq;
    v_has_more := v_clinic.last_seq > v_cutoff_seq;
  end if;

  return jsonb_build_object(
    'data_version', v_clinic.data_version,
    'last_seq', v_clinic.last_seq,
    'next_seq', v_next_seq,
    'has_more', v_has_more,
    'server_time', now(),
    'changes', v_changes
  );
end;
$$;

revoke all on function public.pull_changes(text, bigint, integer, uuid) from public, anon;
grant execute on function public.pull_changes(text, bigint, integer, uuid) to authenticated;
