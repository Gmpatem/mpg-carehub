-- Stage 2 Part 1: Service-role-only helpers for Edge Functions and MPG operator scripts

create or replace function public._require_service_caller()
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  v_claim_role text := current_setting('request.jwt.claim.role', true);
begin
  if current_user in ('postgres', 'supabase_admin', 'service_role') then
    return;
  end if;
  if v_claim_role = 'service_role' then
    return;
  end if;
  raise exception 'service_role_required' using errcode = '42501';
end;
$$;

revoke all on function public._require_service_caller() from public, anon, authenticated;

create or replace function public.admin_create_staff(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_user_id uuid,
  p_full_name text,
  p_username text,
  p_roles text[],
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
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  if not found then
    raise exception 'clinic_not_found';
  end if;

  update public.clinics
  set last_seq = v_new_seq
  where id = p_clinic_id;

  insert into public.staff (
    clinic_id, user_id, full_name, username, roles,
    active, must_change_password, created_by, seq
  )
  values (
    p_clinic_id, p_user_id, btrim(p_full_name), lower(btrim(p_username)), p_roles,
    true, coalesce(p_must_change_password, true), p_actor_staff_id, v_new_seq
  )
  returning * into v_staff;

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;

revoke all on function public.admin_create_staff(uuid, uuid, uuid, text, text, text[], boolean) from public, anon, authenticated;
grant execute on function public.admin_create_staff(uuid, uuid, uuid, text, text, text[], boolean) to service_role;

create or replace function public.admin_set_staff_roles(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_roles text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_staff public.staff%rowtype;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  update public.staff
  set roles = p_roles,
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

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;

revoke all on function public.admin_set_staff_roles(uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.admin_set_staff_roles(uuid, uuid, text[]) to service_role;

create or replace function public.admin_mark_staff_password_reset(
  p_clinic_id uuid,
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
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  update public.staff
  set must_change_password = coalesce(p_must_change_password, true),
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

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;

revoke all on function public.admin_mark_staff_password_reset(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_mark_staff_password_reset(uuid, uuid, boolean) to service_role;

create or replace function public.admin_set_staff_active(
  p_clinic_id uuid,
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
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  update public.staff
  set active = p_active,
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

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;

revoke all on function public.admin_set_staff_active(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_set_staff_active(uuid, uuid, boolean) to service_role;

create or replace function public.admin_mark_brand_files_built(
  p_clinic_id uuid,
  p_seq bigint,
  p_version integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_service_caller();

  update public.clinics
  set brand_files_seq = greatest(brand_files_seq, p_seq),
      brand_files_version = p_version
  where id = p_clinic_id;
end;
$$;

revoke all on function public.admin_mark_brand_files_built(uuid, bigint, integer) from public, anon, authenticated;
grant execute on function public.admin_mark_brand_files_built(uuid, bigint, integer) to service_role;

-- MPG script: log password reset of the only Admin in the activity log
create or replace function public.mpg_log_admin_password_reset(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_op_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  update public.clinics
  set last_seq = v_new_seq
  where id = p_clinic_id;

  update public.staff
  set must_change_password = true,
      seq = v_new_seq
  where id = p_staff_id
    and clinic_id = p_clinic_id;

  v_res := jsonb_build_object(
    'op_id', p_op_id,
    'status', 'ok',
    'seq', v_new_seq,
    'source', 'mpg_reset_only_admin'
  );

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    p_op_id,
    p_clinic_id,
    'staff.mpg_admin_password_reset',
    jsonb_build_object('target_staff_id', p_staff_id),
    p_staff_id,
    null,
    now(),
    v_new_seq,
    'ok',
    null,
    v_res
  );

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return v_res;
end;
$$;

revoke all on function public.mpg_log_admin_password_reset(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.mpg_log_admin_password_reset(uuid, uuid, uuid) to service_role;

-- MPG script: mark database as restored by incrementing data_version
create or replace function public.mpg_mark_database_restored(
  p_clinic_code text default null
)
returns table (
  code text,
  data_version bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_service_caller();

  return query
  update public.clinics c
  set data_version = c.data_version + 1
  where p_clinic_code is null or c.code = lower(btrim(p_clinic_code))
  returning c.code, c.data_version;
end;
$$;

revoke all on function public.mpg_mark_database_restored(text) from public, anon, authenticated;
grant execute on function public.mpg_mark_database_restored(text) to service_role;

-- MPG script: remove a sample hospital cleanly (bypasses immutability only within this tx)
create or replace function public.mpg_remove_sample_clinic(
  p_clinic_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clinic_id uuid;
begin
  perform public._require_service_caller();

  select id into v_clinic_id
  from public.clinics
  where code = lower(btrim(p_clinic_code));

  if not found then
    return;
  end if;

  perform set_config('app.allow_clinic_purge', 'on', true);

  delete from public.stock_movements where clinic_id = v_clinic_id;
  delete from public.stock_levels where clinic_id = v_clinic_id;
  delete from public.dispenses where clinic_id = v_clinic_id;
  delete from public.stock_documents where clinic_id = v_clinic_id;
  delete from public.batches where clinic_id = v_clinic_id;
  delete from public.payments where clinic_id = v_clinic_id;
  delete from public.cash_closings where clinic_id = v_clinic_id;
  delete from public.bill_items where clinic_id = v_clinic_id;
  delete from public.bed_stays where clinic_id = v_clinic_id;
  delete from public.product_barcodes where clinic_id = v_clinic_id;
  delete from public.product_units where clinic_id = v_clinic_id;
  delete from public.products where clinic_id = v_clinic_id;
  delete from public.services where clinic_id = v_clinic_id;
  delete from public.visits where clinic_id = v_clinic_id;
  delete from public.patients where clinic_id = v_clinic_id;
  delete from public.devices where clinic_id = v_clinic_id;
  delete from public.issues where clinic_id = v_clinic_id;
  delete from public.ops where clinic_id = v_clinic_id;
  delete from public.app_errors where clinic_id = v_clinic_id;
  delete from public.staff where clinic_id = v_clinic_id;
  delete from public.clinics where id = v_clinic_id;
end;
$$;

revoke all on function public.mpg_remove_sample_clinic(text) from public, anon, authenticated;
grant execute on function public.mpg_remove_sample_clinic(text) to service_role;

-- MPG script: seed invented small or full (20k/60k/200k/80k/2k) benchmark hospital
create or replace function public.mpg_seed_sample_hospital(
  p_clinic_id uuid,
  p_patient_count integer default 25,
  p_visit_count integer default 40,
  p_item_count integer default 80,
  p_payment_count integer default 35,
  p_product_count integer default 15
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid;
  v_cashier_id uuid;
  v_device_id uuid;
  v_seq bigint;
  v_prod_base integer := 1;
begin
  perform public._require_service_caller();

  select id into v_admin_id from public.staff where clinic_id = p_clinic_id and 'admin' = any(roles) limit 1;
  select coalesce(
    (select id from public.staff where clinic_id = p_clinic_id and 'cashier' = any(roles) limit 1),
    v_admin_id
  ) into v_cashier_id;

  select last_seq + 1 into v_seq from public.clinics where id = p_clinic_id for update;

  v_device_id := extensions.gen_random_uuid();
  insert into public.devices (id, clinic_id, device_number, label, department, created_by, seq)
  values (v_device_id, p_clinic_id, 1, 'Cashier 1', 'cashier', v_cashier_id, v_seq);

  update public.clinics
  set next_device_number = 2,
      next_patient_seq = p_patient_count + 1,
      next_visit_seq = p_visit_count + 1,
      last_seq = v_seq + 1,
      seq = v_seq + 1
  where id = p_clinic_id;

  v_seq := v_seq + 1;

  -- Services
  insert into public.services (id, clinic_id, name, category, price, active, created_by, seq)
  values
    (extensions.gen_random_uuid(), p_clinic_id, 'General Consultation', 'consultation', 3000, true, v_admin_id, v_seq),
    (extensions.gen_random_uuid(), p_clinic_id, 'Malaria RDT', 'lab', 1500, true, v_admin_id, v_seq),
    (extensions.gen_random_uuid(), p_clinic_id, 'Wound Dressing', 'procedure', 2000, true, v_admin_id, v_seq),
    (extensions.gen_random_uuid(), p_clinic_id, 'General Ward Bed', 'room', 5000, true, v_admin_id, v_seq);

  -- Products & units
  with prod_rows as (
    select
      gs as n,
      extensions.gen_random_uuid() as pid,
      extensions.gen_random_uuid() as uid
    from generate_series(1, p_product_count) as gs
  ),
  ins_prod as (
    insert into public.products (id, clinic_id, name, strength, form, category, smallest_unit_name, low_stock_level, active, created_by, seq)
    select
      pid,
      p_clinic_id,
      'Sample Drug ' || n,
      case when n % 2 = 0 then '500 mg' else '250 mg' end,
      'Tablet',
      'Essential Medicine',
      'tablet',
      50,
      true,
      v_admin_id,
      v_seq + n
    from prod_rows
  )
  insert into public.product_units (id, clinic_id, product_id, name, size, selling_price, active, created_by, seq)
  select
    uid,
    p_clinic_id,
    pid,
    'box',
    10,
    1000 + (n % 20) * 100,
    true,
    v_admin_id,
    v_seq + n
  from prod_rows;

  v_seq := v_seq + p_product_count;

  -- Deterministic synthetic UUIDs for patients & visits so child rows join cleanly in SQL
  insert into public.patients (id, clinic_id, patient_number, full_name, phone, sex, birth_date, birth_date_is_estimated, is_unknown_patient, created_by, seq)
  select
    extensions.gen_random_uuid(),
    p_clinic_id,
    'P-' || lpad(gs::text, 5, '0'),
    'Sample Patient ' || gs,
    '+237 600' || lpad(gs::text, 6, '0'),
    case when gs % 2 = 0 then 'female' else 'male' end,
    date '1970-01-01' + ((gs * 17) % 15000),
    false,
    false,
    v_cashier_id,
    v_seq + gs
  from generate_series(1, p_patient_count) as gs;

  v_seq := v_seq + p_patient_count;

  -- Visits linked to numbered patients
  insert into public.visits (id, clinic_id, patient_id, visit_number, opened_at, is_walk_in, is_emergency, created_by, seq)
  select
    extensions.gen_random_uuid(),
    p_clinic_id,
    p.id,
    'V-' || lpad(gs::text, 6, '0'),
    now() - ((gs % 90) * interval '1 hour'),
    false,
    false,
    v_cashier_id,
    v_seq + gs
  from generate_series(1, p_visit_count) as gs
  join public.patients p
    on p.clinic_id = p_clinic_id
   and p.patient_number = 'P-' || lpad((((gs - 1) % p_patient_count) + 1)::text, 5, '0');

  v_seq := v_seq + p_visit_count;

  -- Bill items
  insert into public.bill_items (id, clinic_id, visit_id, kind, name, unit_name, unit_size, quantity, unit_price, amount, created_by, seq)
  select
    extensions.gen_random_uuid(),
    p_clinic_id,
    v.id,
    'service',
    'Sample Consultation',
    'item',
    1,
    1,
    3000,
    3000,
    v_cashier_id,
    v_seq + gs
  from generate_series(1, p_item_count) as gs
  join public.visits v
    on v.clinic_id = p_clinic_id
   and v.visit_number = 'V-' || lpad((((gs - 1) % p_visit_count) + 1)::text, 6, '0');

  v_seq := v_seq + p_item_count;

  -- Payments
  insert into public.payments (id, clinic_id, visit_id, receipt_number, kind, method, amount, taken_at, device_id, created_by, seq)
  select
    extensions.gen_random_uuid(),
    p_clinic_id,
    v.id,
    'C1-' || lpad(gs::text, 6, '0'),
    'payment',
    'cash',
    3000,
    v.opened_at + interval '15 minutes',
    v_device_id,
    v_cashier_id,
    v_seq + gs
  from generate_series(1, p_payment_count) as gs
  join public.visits v
    on v.clinic_id = p_clinic_id
   and v.visit_number = 'V-' || lpad((((gs - 1) % p_visit_count) + 1)::text, 6, '0');

  v_seq := v_seq + p_payment_count;

  update public.clinics
  set last_seq = v_seq,
      seq = v_seq
  where id = p_clinic_id;

  return jsonb_build_object(
    'patients', p_patient_count,
    'visits', p_visit_count,
    'bill_items', p_item_count,
    'payments', p_payment_count,
    'products', p_product_count,
    'last_seq', v_seq
  );
end;
$$;

revoke all on function public.mpg_seed_sample_hospital(uuid, integer, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.mpg_seed_sample_hospital(uuid, integer, integer, integer, integer, integer) to service_role;
