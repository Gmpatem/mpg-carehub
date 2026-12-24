-- Stage 2 Part 1: Sync, ops handlers, device registration, number reservation, and app_errors RPC

-- Internal helper: check whether a payload JSON object contains only allowed keys
create or replace function public._assert_json_keys(p_obj jsonb, p_allowed text[])
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_extra text[];
begin
  if p_obj is null or jsonb_typeof(p_obj) <> 'object' then
    raise exception 'payload_must_be_object';
  end if;

  select array_agg(k) into v_extra
  from jsonb_object_keys(p_obj) as k
  where not (k = any(p_allowed));

  if coalesce(array_length(v_extra, 1), 0) > 0 then
    raise exception 'unexpected_fields: %', array_to_string(v_extra, ', ');
  end if;
end;
$$;

revoke all on function public._assert_json_keys(jsonb, text[]) from public, anon, authenticated;

-- Internal helper: authenticate caller, check active status, check clinic code from web address
create or replace function public._require_active_clinic_staff(p_hospital_code text)
returns table (
  staff_id uuid,
  clinic_id uuid,
  clinic_code text,
  roles text[],
  modules text[],
  is_admin boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_norm_code text;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  v_norm_code := lower(btrim(coalesce(p_hospital_code, '')));
  if v_norm_code = '' then
    raise exception 'hospital_code_required' using errcode = '42501';
  end if;

  return query
  select
    s.id,
    c.id,
    c.code,
    s.roles,
    c.modules,
    ('admin' = any(s.roles))
  from public.staff s
  join public.clinics c on c.id = s.clinic_id
  where s.user_id = v_uid;

  if not found then
    raise exception 'staff_not_found' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.staff s where s.user_id = v_uid and s.active = true
  ) then
    raise exception 'staff_inactive' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.staff s
    join public.clinics c on c.id = s.clinic_id
    where s.user_id = v_uid and c.code = v_norm_code
  ) then
    raise exception 'hospital_mismatch' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public._require_active_clinic_staff(text) from public, anon, authenticated;

-- Internal permission helper
create or replace function public._staff_can(p_staff_id uuid, p_action text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff s
    join public.role_permissions rp on rp.role_code = any(s.roles)
    where s.id = p_staff_id
      and s.active = true
      and rp.action = p_action
  );
$$;

revoke all on function public._staff_can(uuid, text) from public, anon, authenticated;

-- Individual op handlers (internal, invoked only by push_ops)

create or replace function public.op_patient_create(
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
  v_patient_number text;
  v_full_name text;
  v_sex text;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'patient_number', 'full_name', 'phone', 'sex',
    'birth_date', 'birth_date_is_estimated', 'is_unknown_patient',
    'address', 'next_of_kin'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_patient_number := btrim(coalesce(p_payload->>'patient_number', ''));
  v_full_name := btrim(coalesce(p_payload->>'full_name', ''));
  v_sex := btrim(coalesce(p_payload->>'sex', ''));

  if v_id is null or v_patient_number = '' or v_full_name = '' then
    raise exception 'invalid_patient_payload';
  end if;
  if v_sex not in ('male', 'female', 'unknown') then
    raise exception 'invalid_patient_sex';
  end if;

  insert into public.patients (
    id, clinic_id, patient_number, full_name, phone, sex,
    birth_date, birth_date_is_estimated, is_unknown_patient,
    address, next_of_kin, created_by, seq
  )
  values (
    v_id,
    p_clinic_id,
    v_patient_number,
    v_full_name,
    nullif(btrim(p_payload->>'phone'), ''),
    v_sex,
    nullif(btrim(p_payload->>'birth_date'), '')::date,
    coalesce((p_payload->>'birth_date_is_estimated')::boolean, false),
    coalesce((p_payload->>'is_unknown_patient')::boolean, false),
    nullif(btrim(p_payload->>'address'), ''),
    nullif(btrim(p_payload->>'next_of_kin'), ''),
    p_staff_id,
    p_seq
  );
end;
$$;

revoke all on function public.op_patient_create(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

create or replace function public.op_patient_update(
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
  v_sex text;
  v_updated integer;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'patient_number', 'full_name', 'phone', 'sex',
    'birth_date', 'birth_date_is_estimated', 'is_unknown_patient',
    'address', 'next_of_kin'
  ]);

  v_id := (p_payload->>'id')::uuid;
  if v_id is null then
    raise exception 'patient_id_required';
  end if;

  if p_payload ? 'sex' then
    v_sex := btrim(coalesce(p_payload->>'sex', ''));
    if v_sex not in ('male', 'female', 'unknown') then
      raise exception 'invalid_patient_sex';
    end if;
  end if;

  update public.patients
  set
    patient_number = case when p_payload ? 'patient_number' then btrim(p_payload->>'patient_number') else patient_number end,
    full_name = case when p_payload ? 'full_name' then btrim(p_payload->>'full_name') else full_name end,
    phone = case when p_payload ? 'phone' then nullif(btrim(p_payload->>'phone'), '') else phone end,
    sex = case when p_payload ? 'sex' then v_sex else sex end,
    birth_date = case when p_payload ? 'birth_date' then nullif(btrim(p_payload->>'birth_date'), '')::date else birth_date end,
    birth_date_is_estimated = case when p_payload ? 'birth_date_is_estimated' then (p_payload->>'birth_date_is_estimated')::boolean else birth_date_is_estimated end,
    is_unknown_patient = case when p_payload ? 'is_unknown_patient' then (p_payload->>'is_unknown_patient')::boolean else is_unknown_patient end,
    address = case when p_payload ? 'address' then nullif(btrim(p_payload->>'address'), '') else address end,
    next_of_kin = case when p_payload ? 'next_of_kin' then nullif(btrim(p_payload->>'next_of_kin'), '') else next_of_kin end,
    seq = p_seq
  where id = v_id
    and clinic_id = p_clinic_id;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'patient_not_found';
  end if;
end;
$$;

revoke all on function public.op_patient_update(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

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

  if jsonb_typeof(p_payload->'price') <> 'number' or (p_payload->'price')::text ~ '\.' then
    raise exception 'service_price_must_be_integer';
  end if;
  v_price := (p_payload->>'price')::integer;
  v_active := coalesce((p_payload->>'active')::boolean, true);

  if v_id is null or v_name = '' or v_price < 0 then
    raise exception 'invalid_service_payload';
  end if;

  if exists (
    select 1 from public.services s where s.id = v_id and s.clinic_id <> p_clinic_id
  ) then
    raise exception 'service_belongs_to_other_clinic';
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

create or replace function public.op_product_save(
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
  v_smallest text;
  v_low_stock integer;
  v_active boolean;
  v_unit jsonb;
  v_unit_id uuid;
  v_unit_size integer;
  v_unit_price integer;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'name', 'strength', 'form', 'category',
    'smallest_unit_name', 'low_stock_level', 'active', 'units'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_name := btrim(coalesce(p_payload->>'name', ''));
  v_category := btrim(coalesce(p_payload->>'category', ''));
  v_smallest := btrim(coalesce(p_payload->>'smallest_unit_name', ''));
  v_low_stock := coalesce((p_payload->>'low_stock_level')::integer, 0);
  v_active := coalesce((p_payload->>'active')::boolean, true);

  if v_id is null or v_name = '' or v_category = '' or v_smallest = '' or v_low_stock < 0 then
    raise exception 'invalid_product_payload';
  end if;

  if jsonb_typeof(p_payload->'units') <> 'array' or jsonb_array_length(p_payload->'units') = 0 then
    raise exception 'product_units_required';
  end if;

  if exists (
    select 1 from public.products p where p.id = v_id and p.clinic_id <> p_clinic_id
  ) then
    raise exception 'product_belongs_to_other_clinic';
  end if;

  insert into public.products (
    id, clinic_id, name, strength, form, category,
    smallest_unit_name, low_stock_level, active, created_by, seq
  )
  values (
    v_id,
    p_clinic_id,
    v_name,
    nullif(btrim(p_payload->>'strength'), ''),
    nullif(btrim(p_payload->>'form'), ''),
    v_category,
    v_smallest,
    v_low_stock,
    v_active,
    p_staff_id,
    p_seq
  )
  on conflict (id) do update
  set name = excluded.name,
      strength = excluded.strength,
      form = excluded.form,
      category = excluded.category,
      smallest_unit_name = excluded.smallest_unit_name,
      low_stock_level = excluded.low_stock_level,
      active = excluded.active,
      seq = p_seq
  where public.products.clinic_id = p_clinic_id;

  for v_unit in select value from jsonb_array_elements(p_payload->'units')
  loop
    perform public._assert_json_keys(v_unit, array[
      'id', 'name', 'size', 'selling_price', 'active'
    ]);

    v_unit_id := (v_unit->>'id')::uuid;
    if jsonb_typeof(v_unit->'size') <> 'number' or (v_unit->'size')::text ~ '\.' then
      raise exception 'unit_size_must_be_integer';
    end if;
    v_unit_size := (v_unit->>'size')::integer;

    if (v_unit->'selling_price') is null or jsonb_typeof(v_unit->'selling_price') = 'null' then
      v_unit_price := null;
    else
      if jsonb_typeof(v_unit->'selling_price') <> 'number' or (v_unit->'selling_price')::text ~ '\.' then
        raise exception 'unit_selling_price_must_be_integer';
      end if;
      v_unit_price := (v_unit->>'selling_price')::integer;
    end if;

    if exists (
      select 1 from public.product_units pu
      where pu.id = v_unit_id and (pu.clinic_id <> p_clinic_id or pu.product_id <> v_id)
    ) then
      raise exception 'unit_belongs_to_other_product_or_clinic';
    end if;

    insert into public.product_units (
      id, clinic_id, product_id, name, size, selling_price, active, created_by, seq
    )
    values (
      v_unit_id,
      p_clinic_id,
      v_id,
      btrim(v_unit->>'name'),
      v_unit_size,
      v_unit_price,
      coalesce((v_unit->>'active')::boolean, true),
      p_staff_id,
      p_seq
    )
    on conflict (id) do update
    set name = excluded.name,
        size = excluded.size,
        selling_price = excluded.selling_price,
        active = excluded.active,
        seq = p_seq
    where public.product_units.clinic_id = p_clinic_id
      and public.product_units.product_id = v_id;
  end loop;
end;
$$;

revoke all on function public.op_product_save(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

create or replace function public.op_barcode_link(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_is_admin boolean,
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
  v_product_id uuid;
  v_unit_id uuid;
  v_code text;
  v_active boolean;
  v_existing public.product_barcodes%rowtype;
  v_conflict public.product_barcodes%rowtype;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'product_id', 'unit_id', 'code', 'active'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_product_id := (p_payload->>'product_id')::uuid;
  v_unit_id := (p_payload->>'unit_id')::uuid;
  v_code := btrim(coalesce(p_payload->>'code', ''));
  v_active := coalesce((p_payload->>'active')::boolean, true);

  if v_id is null or v_product_id is null or v_unit_id is null or length(v_code) < 1 or length(v_code) > 48 then
    raise exception 'invalid_barcode_payload';
  end if;

  if not exists (
    select 1
    from public.product_units pu
    where pu.id = v_unit_id
      and pu.product_id = v_product_id
      and pu.clinic_id = p_clinic_id
  ) then
    raise exception 'product_or_unit_not_found';
  end if;

  select * into v_existing
  from public.product_barcodes pb
  where pb.id = v_id;

  if found then
    if v_existing.clinic_id <> p_clinic_id then
      raise exception 'barcode_wrong_clinic';
    end if;

    if (not v_active)
       or v_existing.product_id <> v_product_id
       or v_existing.unit_id <> v_unit_id
       or v_existing.code <> v_code
    then
      if not p_is_admin then
        raise exception 'only_admin_can_move_or_remove_barcode';
      end if;
    end if;

    update public.product_barcodes
    set product_id = v_product_id,
        unit_id = v_unit_id,
        code = v_code,
        active = v_active,
        seq = p_seq
    where id = v_id and clinic_id = p_clinic_id;
    return;
  end if;

  if not v_active then
    if not p_is_admin then
      raise exception 'only_admin_can_remove_barcode';
    end if;
  end if;

  -- Check whether this active code already belongs to another barcode row in this hospital
  select * into v_conflict
  from public.product_barcodes pb
  where pb.clinic_id = p_clinic_id
    and pb.code = v_code
    and pb.active = true;

  if found then
    if not p_is_admin then
      raise exception 'only_admin_can_move_existing_barcode';
    end if;
    update public.product_barcodes
    set active = false,
        seq = p_seq
    where id = v_conflict.id;
  end if;

  insert into public.product_barcodes (
    id, clinic_id, product_id, unit_id, code, active, created_by, seq
  )
  values (
    v_id, p_clinic_id, v_product_id, v_unit_id, v_code, v_active, p_staff_id, p_seq
  );
end;
$$;

revoke all on function public.op_barcode_link(uuid, uuid, boolean, bigint, jsonb) from public, anon, authenticated;

create or replace function public.op_clinic_save(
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
  v_logo text;
begin
  perform public._assert_json_keys(p_payload, array[
    'name', 'short_name', 'logo', 'main_colour', 'phone', 'address',
    'receipt_footer', 'paper_width', 'default_language',
    'unpaid_dispensing', 'room_charge_rule', 'expiry_warning_days'
  ]);

  if p_payload ? 'logo' and jsonb_typeof(p_payload->'logo') <> 'null' then
    v_logo := p_payload->>'logo';
    if v_logo !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' or length(v_logo) > 72000 then
      raise exception 'invalid_logo_format_or_size';
    end if;
  else
    v_logo := null;
  end if;

  update public.clinics
  set name = btrim(coalesce(p_payload->>'name', '')),
      short_name = btrim(coalesce(p_payload->>'short_name', '')),
      logo = case when p_payload ? 'logo' then v_logo else logo end,
      main_colour = btrim(coalesce(p_payload->>'main_colour', '')),
      phone = case when p_payload ? 'phone' then nullif(btrim(p_payload->>'phone'), '') else phone end,
      address = case when p_payload ? 'address' then nullif(btrim(p_payload->>'address'), '') else address end,
      receipt_footer = case when p_payload ? 'receipt_footer' then nullif(btrim(p_payload->>'receipt_footer'), '') else receipt_footer end,
      paper_width = btrim(coalesce(p_payload->>'paper_width', '')),
      default_language = btrim(coalesce(p_payload->>'default_language', '')),
      unpaid_dispensing = btrim(coalesce(p_payload->>'unpaid_dispensing', '')),
      room_charge_rule = btrim(coalesce(p_payload->>'room_charge_rule', '')),
      expiry_warning_days = (p_payload->>'expiry_warning_days')::integer,
      seq = p_seq
  where id = p_clinic_id;
end;
$$;

revoke all on function public.op_clinic_save(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

-- Sending: push_ops (up to 50 ops, each in its own subtransaction, locked clinic seq, idempotent)
create or replace function public.push_ops(
  p_hospital_code text,
  p_ops jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ctx record;
  v_op jsonb;
  v_op_id uuid;
  v_type text;
  v_device_id uuid;
  v_created_at timestamptz;
  v_payload jsonb;
  v_existing_result jsonb;
  v_new_seq bigint;
  v_res jsonb;
  v_results jsonb := '[]'::jsonb;
  v_reason text;
begin
  select * into v_ctx from public._require_active_clinic_staff(p_hospital_code);

  if p_ops is null or jsonb_typeof(p_ops) <> 'array' then
    raise exception 'ops_must_be_array';
  end if;
  if jsonb_array_length(p_ops) = 0 or jsonb_array_length(p_ops) > 50 then
    raise exception 'ops_batch_size_must_be_1_to_50';
  end if;

  for v_op in select value from jsonb_array_elements(p_ops)
  loop
    v_op_id := null;
    v_type := '';
    v_device_id := null;
    v_created_at := now();
    v_payload := '{}'::jsonb;

    begin
      perform public._assert_json_keys(v_op, array[
        'op_id', 'type', 'device_id', 'created_at', 'payload'
      ]);
      v_op_id := (v_op->>'op_id')::uuid;
      v_type := btrim(coalesce(v_op->>'type', ''));
      v_device_id := nullif(btrim(coalesce(v_op->>'device_id', '')), '')::uuid;
      v_created_at := (v_op->>'created_at')::timestamptz;
      v_payload := v_op->'payload';
      if v_op_id is null or v_type = '' or v_payload is null then
        raise exception 'invalid_op_envelope';
      end if;
    exception when others then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'op_id', v_op->>'op_id',
        'status', 'rejected',
        'reason', sqlerrm
      ));
      continue;
    end;

    -- Fast idempotency check
    select o.result into v_existing_result
    from public.ops o
    where o.id = v_op_id and o.clinic_id = v_ctx.clinic_id;

    if found then
      v_results := v_results || jsonb_build_array(v_existing_result);
      continue;
    end if;

    -- Handle each op in its own subtransaction (savepoint)
    begin
      -- Lock hospital row before advancing change number or reading idempotency state under race
      select c.last_seq + 1 into v_new_seq
      from public.clinics c
      where c.id = v_ctx.clinic_id
      for update;

      -- Re-check idempotency after acquiring clinic lock (prevents concurrent duplicate double-apply)
      select o.result into v_existing_result
      from public.ops o
      where o.id = v_op_id and o.clinic_id = v_ctx.clinic_id;

      if found then
        v_results := v_results || jsonb_build_array(v_existing_result);
        continue;
      end if;

      -- Check active status again and role permission
      if not public._staff_can(v_ctx.staff_id, v_type) then
        raise exception 'forbidden_role_for_op: %', v_type;
      end if;

      -- Check module enabled for pharmacy/inventory ops
      if v_type in (
        'product.save', 'barcode.link', 'dispense.record', 'dispense.return',
        'stock.receive', 'stock.transfer', 'stock.count', 'stock.opening'
      ) and not ('pharmacy' = any(v_ctx.modules)) then
        raise exception 'module_disabled: pharmacy';
      end if;

      if v_device_id is not null and not exists (
        select 1 from public.devices d where d.id = v_device_id and d.clinic_id = v_ctx.clinic_id
      ) then
        raise exception 'unknown_device';
      end if;

      -- Advance clinic seq inside subtransaction (rolled back automatically if handler fails)
      update public.clinics
      set last_seq = v_new_seq
      where id = v_ctx.clinic_id;

      case v_type
        when 'patient.create' then
          perform public.op_patient_create(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'patient.update' then
          perform public.op_patient_update(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'service.save' then
          perform public.op_service_save(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'product.save' then
          perform public.op_product_save(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'barcode.link' then
          perform public.op_barcode_link(v_ctx.clinic_id, v_ctx.staff_id, v_ctx.is_admin, v_new_seq, v_payload);
        when 'clinic.save' then
          perform public.op_clinic_save(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        else
          raise exception 'unsupported_op_type: %', v_type;
      end case;

      -- Flag wrong computer clock (> 5 minutes difference)
      if abs(extract(epoch from (now() - v_created_at))) > 300 then
        insert into public.issues (
          clinic_id, kind, record_id, details, created_by, seq
        )
        values (
          v_ctx.clinic_id,
          'clock_wrong',
          v_op_id,
          jsonb_build_object('device_time', v_created_at, 'server_time', now()),
          v_ctx.staff_id,
          v_new_seq
        );
      end if;

      v_res := jsonb_build_object(
        'op_id', v_op_id,
        'status', 'ok',
        'seq', v_new_seq
      );

      insert into public.ops (
        id, clinic_id, type, content, staff_id, device_id, device_time,
        seq, status, reason, result
      )
      values (
        v_op_id, v_ctx.clinic_id, v_type, v_payload, v_ctx.staff_id, v_device_id, v_created_at,
        v_new_seq, 'ok', null, v_res
      );

      -- Broadcast only the new change number to the clinic private channel
      perform realtime.send(
        jsonb_build_object('seq', v_new_seq),
        'clinic_change',
        'clinic:' || v_ctx.clinic_id::text,
        true
      );

      v_results := v_results || jsonb_build_array(v_res);
    exception when others then
      -- Subtransaction rolled back any clinic seq increment, table writes, and realtime.send
      v_reason := sqlerrm;
      v_res := jsonb_build_object(
        'op_id', v_op_id,
        'status', 'rejected',
        'reason', v_reason
      );

      begin
        insert into public.ops (
          id, clinic_id, type, content, staff_id, device_id, device_time,
          seq, status, reason, result
        )
        values (
          v_op_id, v_ctx.clinic_id, v_type, v_payload, v_ctx.staff_id, v_device_id, v_created_at,
          0, 'rejected', v_reason, v_res
        );
      exception when unique_violation then
        select o.result into v_res
        from public.ops o
        where o.id = v_op_id and o.clinic_id = v_ctx.clinic_id;
      end;

      v_results := v_results || jsonb_build_array(v_res);
    end;
  end loop;

  return v_results;
end;
$$;

revoke all on function public.push_ops(text, jsonb) from public, anon;
grant execute on function public.push_ops(text, jsonb) to authenticated;

-- Receiving: pull_changes (never splitting one change number across two pages, index-backed)
create or replace function public.pull_changes(
  p_hospital_code text,
  p_since_seq bigint default 0,
  p_limit integer default 1000
)
returns jsonb
language plpgsql
stable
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

  -- Each branch uses (clinic_id, seq) index with LIMIT v_fetch_limit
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

  -- More than v_limit rows available: inspect the seq of the (v_limit + 1)th row
  select b.seq into v_cutoff_seq
  from _pull_buf b
  order by b.seq asc
  offset v_limit
  limit 1;

  if v_cutoff_seq > v_min_seq then
    -- Trim everything at or above v_cutoff_seq so that v_cutoff_seq is never split across pages
    select coalesce(jsonb_agg(jsonb_build_object('table', b.tbl, 'seq', b.seq, 'row', b.row_data) order by b.seq asc), '[]'::jsonb),
           coalesce(max(b.seq), p_since_seq)
    into v_changes, v_next_seq
    from _pull_buf b
    where b.seq < v_cutoff_seq;

    v_has_more := true;
  else
    -- Single seq touches more than v_limit rows: return that whole seq transaction without splitting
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

-- Note: pull_changes creates a temp table so it cannot be strictly VOLATILE-less STABLE!
alter function public.pull_changes(text, bigint, integer) volatile;
revoke all on function public.pull_changes(text, bigint, integer) from public, anon;
grant execute on function public.pull_changes(text, bigint, integer) to authenticated;

-- Register a computer device (never reuses device numbers)
create or replace function public.register_device(
  p_hospital_code text,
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
  v_dev_num integer;
  v_new_seq bigint;
  v_device public.devices%rowtype;
begin
  select * into v_ctx from public._require_active_clinic_staff(p_hospital_code);

  if not public._staff_can(v_ctx.staff_id, 'device.register') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_label := btrim(coalesce(p_label, ''));
  v_dept := btrim(coalesce(p_department, ''));
  if v_label = '' or length(v_label) > 80 then
    raise exception 'invalid_device_label';
  end if;
  if v_dept not in ('cashier', 'pharmacy', 'store', 'office') then
    raise exception 'invalid_device_department';
  end if;

  select next_device_number, last_seq + 1
  into v_dev_num, v_new_seq
  from public.clinics
  where id = v_ctx.clinic_id
  for update;

  update public.clinics
  set next_device_number = v_dev_num + 1,
      last_seq = v_new_seq
  where id = v_ctx.clinic_id;

  insert into public.devices (
    clinic_id, device_number, label, department, created_by, seq
  )
  values (
    v_ctx.clinic_id, v_dev_num, v_label, v_dept, v_ctx.staff_id, v_new_seq
  )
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

revoke all on function public.register_device(text, text, text) from public, anon;
grant execute on function public.register_device(text, text, text) to authenticated;

-- Reserve patient or visit numbers offline block
create or replace function public.reserve_numbers(
  p_hospital_code text,
  p_kind text,
  p_count integer default 200
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ctx record;
  v_kind text;
  v_count integer;
  v_start bigint;
  v_end bigint;
begin
  select * into v_ctx from public._require_active_clinic_staff(p_hospital_code);

  if not public._staff_can(v_ctx.staff_id, 'numbers.reserve') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_kind := btrim(coalesce(p_kind, ''));
  v_count := coalesce(p_count, 200);

  if v_kind not in ('patient', 'visit') then
    raise exception 'invalid_number_kind';
  end if;
  if v_count < 1 or v_count > 500 then
    raise exception 'invalid_number_count';
  end if;

  if v_kind = 'patient' then
    select next_patient_seq into v_start
    from public.clinics
    where id = v_ctx.clinic_id
    for update;

    v_end := v_start + v_count - 1;
    update public.clinics
    set next_patient_seq = v_end + 1
    where id = v_ctx.clinic_id;

    return jsonb_build_object(
      'kind', 'patient',
      'prefix', 'P-',
      'start', v_start,
      'end', v_end,
      'count', v_count
    );
  end if;

  select next_visit_seq into v_start
  from public.clinics
  where id = v_ctx.clinic_id
  for update;

  v_end := v_start + v_count - 1;
  update public.clinics
  set next_visit_seq = v_end + 1
  where id = v_ctx.clinic_id;

  return jsonb_build_object(
    'kind', 'visit',
    'prefix', 'V-',
    'start', v_start,
    'end', v_end,
    'count', v_count
  );
end;
$$;

revoke all on function public.reserve_numbers(text, text, integer) from public, anon;
grant execute on function public.reserve_numbers(text, text, integer) to authenticated;

-- Safe error reporting: accepts ONLY spec fields and refuses all others
create or replace function public.report_app_error(
  p_payload jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ctx record;
  v_code text;
  v_screen text;
  v_err_code text;
  v_version text;
  v_device_num integer;
  v_occurred_at timestamptz;
  v_id uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'error_code', 'screen', 'app_version', 'device_number', 'hospital_code', 'occurred_at'
  ]);

  v_code := lower(btrim(coalesce(p_payload->>'hospital_code', '')));
  select * into v_ctx from public._require_active_clinic_staff(v_code);

  v_screen := btrim(coalesce(p_payload->>'screen', ''));
  v_err_code := btrim(coalesce(p_payload->>'error_code', ''));
  v_version := btrim(coalesce(p_payload->>'app_version', ''));
  v_occurred_at := (p_payload->>'occurred_at')::timestamptz;

  if (p_payload->'device_number') is null or jsonb_typeof(p_payload->'device_number') = 'null' then
    v_device_num := null;
  else
    if jsonb_typeof(p_payload->'device_number') <> 'number' or (p_payload->'device_number')::text ~ '\.' then
      raise exception 'invalid_device_number';
    end if;
    v_device_num := (p_payload->>'device_number')::integer;
  end if;

  if v_screen = '' or v_err_code = '' or v_version = '' or v_occurred_at is null then
    raise exception 'missing_required_app_error_fields';
  end if;

  insert into public.app_errors (
    clinic_id, hospital_code, device_number, screen, error_code, app_version, occurred_at
  )
  values (
    v_ctx.clinic_id, v_ctx.clinic_code, v_device_num, v_screen, v_err_code, v_version, v_occurred_at
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.report_app_error(jsonb) from public, anon;
grant execute on function public.report_app_error(jsonb) to authenticated;
