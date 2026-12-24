-- Stage 2 Part 1: Service-role helpers for Edge Functions (with ops audit log) and MPG scripts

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
  v_op_id uuid := extensions.gen_random_uuid();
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

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'roles', v_staff.roles
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.create', v_content, p_actor_staff_id, null, now(),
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

revoke all on function public.admin_create_staff(uuid, uuid, uuid, text, text, text[], boolean) from public, anon, authenticated;
grant execute on function public.admin_create_staff(uuid, uuid, uuid, text, text, text[], boolean) to service_role;

drop function if exists public.admin_set_staff_roles(uuid, uuid, text[]);

create or replace function public.admin_set_staff_roles(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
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

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'roles', v_staff.roles
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.set_roles', v_content, p_actor_staff_id, null, now(),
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

revoke all on function public.admin_set_staff_roles(uuid, uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.admin_set_staff_roles(uuid, uuid, uuid, text[]) to service_role;

drop function if exists public.admin_mark_staff_password_reset(uuid, uuid, boolean);

create or replace function public.admin_mark_staff_password_reset(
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

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'roles', v_staff.roles
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.reset_password', v_content, p_actor_staff_id, null, now(),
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

revoke all on function public.admin_mark_staff_password_reset(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_mark_staff_password_reset(uuid, uuid, uuid, boolean) to service_role;

drop function if exists public.admin_set_staff_active(uuid, uuid, boolean);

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

create or replace function public.admin_set_own_password(
  p_clinic_id uuid,
  p_staff_id uuid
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
  set must_change_password = false,
      seq = v_new_seq
  where id = p_staff_id
    and clinic_id = p_clinic_id
    and active = true
  returning * into v_staff;

  if not found then
    raise exception 'staff_not_found';
  end if;

  update public.clinics
  set last_seq = v_new_seq
  where id = p_clinic_id;

  v_content := jsonb_build_object(
    'actor_staff_id', p_staff_id,
    'target_staff_id', p_staff_id,
    'target_username', v_staff.username,
    'roles', v_staff.roles
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.set_own_password', v_content, p_staff_id, null, now(),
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

revoke all on function public.admin_set_own_password(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_set_own_password(uuid, uuid) to service_role;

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
  v_target public.staff%rowtype;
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
    and clinic_id = p_clinic_id
  returning * into v_target;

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
    jsonb_build_object(
      'target_staff_id', p_staff_id,
      'target_username', v_target.username,
      'roles', v_target.roles
    ),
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

-- MPG script: mark database as restored, advancing patient/visit (+10,000) and device (+100) counters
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
  set data_version = c.data_version + 1,
      next_patient_seq = c.next_patient_seq + 10000,
      next_visit_seq = c.next_visit_seq + 10000,
      next_device_number = c.next_device_number + 100
  where p_clinic_code is null or c.code = lower(btrim(p_clinic_code))
  returning c.code, c.data_version;
end;
$$;

revoke all on function public.mpg_mark_database_restored(text) from public, anon, authenticated;
grant execute on function public.mpg_mark_database_restored(text) to service_role;

-- MPG script: roll back a failed create-hospital.mjs attempt cleanly before any data exists
create or replace function public.mpg_cleanup_failed_hospital_setup(
  p_clinic_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_service_caller();

  if exists (select 1 from public.patients where clinic_id = p_clinic_id)
     or exists (select 1 from public.visits where clinic_id = p_clinic_id)
     or exists (select 1 from public.payments where clinic_id = p_clinic_id)
  then
    raise exception 'cannot_cleanup_hospital_with_clinical_data';
  end if;

  perform set_config('app.allow_clinic_purge', 'on', true);

  delete from public.ops where clinic_id = p_clinic_id;
  delete from public.devices where clinic_id = p_clinic_id;
  delete from public.staff where clinic_id = p_clinic_id;
  delete from public.clinics where id = p_clinic_id;
end;
$$;

revoke all on function public.mpg_cleanup_failed_hospital_setup(uuid) from public, anon, authenticated;
grant execute on function public.mpg_cleanup_failed_hospital_setup(uuid) to service_role;

-- MPG script: remove ONLY sample hospitals (refuses is_sample = false)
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
  v_is_sample boolean;
begin
  perform public._require_service_caller();

  select id, is_sample into v_clinic_id, v_is_sample
  from public.clinics
  where code = lower(btrim(p_clinic_code));

  if not found then
    return;
  end if;

  if not v_is_sample then
    raise exception 'cannot_delete_non_sample_clinic';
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

-- Step-by-step sample seeding helper (stays well below PostgREST's 8-second statement timeout for 362k+ rows)
create or replace function public.mpg_seed_sample_step(
  p_clinic_id uuid,
  p_step text,
  p_offset integer default 0,
  p_count integer default 5000,
  p_total_patients integer default 20000,
  p_total_visits integer default 60000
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
  v_start integer := p_offset + 1;
  v_end integer := p_offset + p_count;
begin
  perform public._require_service_caller();

  select id into v_admin_id from public.staff where clinic_id = p_clinic_id and 'admin' = any(roles) limit 1;
  select coalesce(
    (select id from public.staff where clinic_id = p_clinic_id and 'cashier' = any(roles) limit 1),
    v_admin_id
  ) into v_cashier_id;

  select last_seq into v_seq from public.clinics where id = p_clinic_id for update;

  if p_step = 'init' then
    v_seq := v_seq + 1;
    v_device_id := extensions.gen_random_uuid();
    insert into public.devices (id, clinic_id, device_number, label, department, created_by, seq)
    values (v_device_id, p_clinic_id, 1, 'Cashier 1', 'cashier', v_cashier_id, v_seq);

    insert into public.services (id, clinic_id, name, category, price, active, created_by, seq)
    values
      (extensions.gen_random_uuid(), p_clinic_id, 'General Consultation', 'consultation', 3000, true, v_admin_id, v_seq),
      (extensions.gen_random_uuid(), p_clinic_id, 'Malaria RDT', 'lab', 1500, true, v_admin_id, v_seq),
      (extensions.gen_random_uuid(), p_clinic_id, 'Wound Dressing', 'procedure', 2000, true, v_admin_id, v_seq),
      (extensions.gen_random_uuid(), p_clinic_id, 'General Ward Bed', 'room', 5000, true, v_admin_id, v_seq);

    update public.clinics
    set next_device_number = 2,
        next_patient_seq = p_total_patients + 1,
        next_visit_seq = p_total_visits + 1,
        last_seq = v_seq,
        seq = v_seq
    where id = p_clinic_id;

  elsif p_step = 'products' then
    with prod_rows as (
      select gs as n, extensions.gen_random_uuid() as pid, extensions.gen_random_uuid() as uid
      from generate_series(v_start, v_end) as gs
    ),
    ins_prod as (
      insert into public.products (id, clinic_id, name, strength, form, category, smallest_unit_name, low_stock_level, active, created_by, seq)
      select pid, p_clinic_id, 'Sample Drug ' || n, case when n % 2 = 0 then '500 mg' else '250 mg' end, 'Tablet', 'Essential Medicine', 'tablet', 50, true, v_admin_id, v_seq + n - p_offset
      from prod_rows
    )
    insert into public.product_units (id, clinic_id, product_id, name, size, selling_price, active, created_by, seq)
    select uid, p_clinic_id, pid, 'box', 10, 1000 + (n % 20) * 100, true, v_admin_id, v_seq + n - p_offset
    from prod_rows;

    v_seq := v_seq + p_count;
    update public.clinics set last_seq = v_seq, seq = v_seq where id = p_clinic_id;

  elsif p_step = 'patients' then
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
      v_seq + gs - p_offset
    from generate_series(v_start, v_end) as gs;

    v_seq := v_seq + p_count;
    update public.clinics set last_seq = v_seq, seq = v_seq where id = p_clinic_id;

  elsif p_step = 'visits' then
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
      v_seq + gs - p_offset
    from generate_series(v_start, v_end) as gs
    join public.patients p
      on p.clinic_id = p_clinic_id
     and p.patient_number = 'P-' || lpad((((gs - 1) % p_total_patients) + 1)::text, 5, '0');

    v_seq := v_seq + p_count;
    update public.clinics set last_seq = v_seq, seq = v_seq where id = p_clinic_id;

  elsif p_step = 'bill_items' then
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
      v_seq + gs - p_offset
    from generate_series(v_start, v_end) as gs
    join public.visits v
      on v.clinic_id = p_clinic_id
     and v.visit_number = 'V-' || lpad((((gs - 1) % p_total_visits) + 1)::text, 6, '0');

    v_seq := v_seq + p_count;
    update public.clinics set last_seq = v_seq, seq = v_seq where id = p_clinic_id;

  elsif p_step = 'payments' then
    select id into v_device_id from public.devices where clinic_id = p_clinic_id order by device_number asc limit 1;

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
      v_seq + gs - p_offset
    from generate_series(v_start, v_end) as gs
    join public.visits v
      on v.clinic_id = p_clinic_id
     and v.visit_number = 'V-' || lpad((((gs - 1) % p_total_visits) + 1)::text, 6, '0');

    v_seq := v_seq + p_count;
    update public.clinics set last_seq = v_seq, seq = v_seq where id = p_clinic_id;

  else
    raise exception 'unknown_seed_step: %', p_step;
  end if;

  return jsonb_build_object('step', p_step, 'offset', p_offset, 'count', p_count, 'last_seq', v_seq);
end;
$$;

revoke all on function public.mpg_seed_sample_step(uuid, text, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.mpg_seed_sample_step(uuid, text, integer, integer, integer, integer) to service_role;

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
  v_res jsonb;
begin
  perform public._require_service_caller();

  perform public.mpg_seed_sample_step(p_clinic_id, 'init', 0, 0, p_patient_count, p_visit_count);
  perform public.mpg_seed_sample_step(p_clinic_id, 'products', 0, p_product_count, p_patient_count, p_visit_count);
  perform public.mpg_seed_sample_step(p_clinic_id, 'patients', 0, p_patient_count, p_patient_count, p_visit_count);
  perform public.mpg_seed_sample_step(p_clinic_id, 'visits', 0, p_visit_count, p_patient_count, p_visit_count);
  perform public.mpg_seed_sample_step(p_clinic_id, 'bill_items', 0, p_item_count, p_patient_count, p_visit_count);
  v_res := public.mpg_seed_sample_step(p_clinic_id, 'payments', 0, p_payment_count, p_patient_count, p_visit_count);

  return jsonb_build_object(
    'patients', p_patient_count,
    'visits', p_visit_count,
    'bill_items', p_item_count,
    'payments', p_payment_count,
    'products', p_product_count,
    'last_seq', (v_res->>'last_seq')::bigint
  );
end;
$$;

revoke all on function public.mpg_seed_sample_hospital(uuid, integer, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.mpg_seed_sample_hospital(uuid, integer, integer, integer, integer, integer) to service_role;
