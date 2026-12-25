-- Stage 6: Admission (room charge rule, bed stays, admit, change bed, discharge, undo discharge)

-- 1. Permission: visit.undo_discharge for cashier
insert into public.role_permissions (role_code, action)
values ('cashier', 'visit.undo_discharge')
on conflict do nothing;

-- 2. Pure-Postgres UUIDv5 helper matching src/lib/uuidV5.ts (RFC 4122, SHA-1)
create or replace function public._uuid_v5(
  p_namespace uuid,
  p_name text
)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ns_bytes bytea;
  v_hash bytea;
  v_hex text;
begin
  v_ns_bytes := decode(replace(p_namespace::text, '-', ''), 'hex');
  v_hash := substring(extensions.digest(v_ns_bytes || convert_to(p_name, 'UTF8'), 'sha1') from 1 for 16);
  v_hash := set_byte(v_hash, 6, (get_byte(v_hash, 6) & 15) | 80);   -- version 5
  v_hash := set_byte(v_hash, 8, (get_byte(v_hash, 8) & 63) | 128);  -- variant RFC 4122
  v_hex := encode(v_hash, 'hex');
  return (
    substr(v_hex, 1, 8) || '-' ||
    substr(v_hex, 9, 4) || '-' ||
    substr(v_hex, 13, 4) || '-' ||
    substr(v_hex, 17, 4) || '-' ||
    substr(v_hex, 21, 12)
  )::uuid;
end;
$$;

revoke all on function public._uuid_v5(uuid, text) from public, anon, authenticated;

-- 3. Shared room charge calculation matching src/rules/admission.ts
create or replace function public._compute_room_charges(
  p_admitted_at timestamptz,
  p_leaving_at timestamptz,
  p_rule text,
  p_time_zone text,
  p_bed_stays jsonb
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_tz text := coalesce(nullif(btrim(p_time_zone), ''), 'UTC');
  v_unit_name text := case when p_rule = 'per_day' then 'day' else 'night' end;
  v_valid_stays jsonb := '[]'::jsonb;
  v_stay jsonb;
  v_started timestamptz;
  v_ended timestamptz;
  v_start_day date;
  v_end_day date;
  v_cursor_day date;
  v_mid_ts timestamptz;
  v_nights integer := 0;
  v_counts jsonb := '{}'::jsonb;
  v_active_id text;
  v_last_id text;
  v_i integer;
  v_n integer;
  v_qty integer;
  v_price integer;
  v_amount integer;
  v_total_units integer := 0;
  v_total_amount integer := 0;
  v_lines jsonb := '[]'::jsonb;
begin
  -- Filter out replaced stays (ended_at <= started_at) and sort by started_at asc
  select coalesce(jsonb_agg(s.elem order by (s.elem->>'started_at')::timestamptz asc), '[]'::jsonb)
  into v_valid_stays
  from jsonb_array_elements(coalesce(p_bed_stays, '[]'::jsonb)) as s(elem)
  where (s.elem->>'ended_at') is null
     or (s.elem->>'ended_at')::timestamptz > (s.elem->>'started_at')::timestamptz;

  v_n := jsonb_array_length(v_valid_stays);
  if v_n = 0 then
    return jsonb_build_object(
      'unit_name', v_unit_name,
      'total_units', 0,
      'total_amount', 0,
      'lines', '[]'::jsonb
    );
  end if;

  v_start_day := (p_admitted_at at time zone v_tz)::date;
  v_end_day := (p_leaving_at at time zone v_tz)::date;
  v_last_id := (v_valid_stays -> (v_n - 1))->>'id';

  v_cursor_day := v_start_day + 1;
  while v_cursor_day <= v_end_day loop
    v_mid_ts := (v_cursor_day::timestamp at time zone v_tz);
    if v_mid_ts <= p_leaving_at then
      v_nights := v_nights + 1;
      v_active_id := v_last_id;
      for v_i in reverse (v_n - 1)..0 loop
        v_stay := v_valid_stays -> v_i;
        v_started := (v_stay->>'started_at')::timestamptz;
        v_ended := case when (v_stay->>'ended_at') is null then null else (v_stay->>'ended_at')::timestamptz end;
        if v_started <= v_mid_ts and (v_ended is null or v_mid_ts < v_ended) then
          v_active_id := v_stay->>'id';
          exit;
        end if;
      end loop;
      v_counts := jsonb_set(
        v_counts,
        array[v_active_id],
        to_jsonb(coalesce((v_counts->>v_active_id)::integer, 0) + 1),
        true
      );
    end if;
    v_cursor_day := v_cursor_day + 1;
  end loop;

  if p_rule = 'per_day' or v_nights = 0 then
    v_counts := jsonb_set(
      v_counts,
      array[v_last_id],
      to_jsonb(coalesce((v_counts->>v_last_id)::integer, 0) + 1),
      true
    );
  end if;

  for v_i in 0..(v_n - 1) loop
    v_stay := v_valid_stays -> v_i;
    v_qty := coalesce((v_counts->>(v_stay->>'id'))::integer, 0);
    if v_qty <= 0 then
      continue;
    end if;
    v_price := (v_stay->>'price_per_night')::integer;
    v_amount := v_qty * v_price;
    v_total_units := v_total_units + v_qty;
    v_total_amount := v_total_amount + v_amount;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'bed_stay_id', v_stay->>'id',
      'room_service_id', v_stay->>'room_service_id',
      'room_name', coalesce(v_stay->>'room_name', ''),
      'bed_label', v_stay->>'bed_label',
      'started_at', v_stay->>'started_at',
      'ended_at', v_stay->'ended_at',
      'unit_name', v_unit_name,
      'unit_price', v_price,
      'quantity', v_qty,
      'amount', v_amount
    ));
  end loop;

  return jsonb_build_object(
    'unit_name', v_unit_name,
    'total_units', v_total_units,
    'total_amount', v_total_amount,
    'lines', v_lines
  );
end;
$$;

revoke all on function public._compute_room_charges(timestamptz, timestamptz, text, text, jsonb) from public, anon;
grant execute on function public._compute_room_charges(timestamptz, timestamptz, text, text, jsonb) to authenticated;

-- 4. visit.admit
create or replace function public.op_visit_admit(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit_id uuid;
  v_bed_stay_id uuid;
  v_room_service_id uuid;
  v_bed_label text;
  v_admitted_at timestamptz;
  v_visit public.visits%rowtype;
  v_service public.services%rowtype;
  v_clinic public.clinics%rowtype;
begin
  perform public._assert_json_keys(p_payload, array[
    'visit_id', 'bed_stay_id', 'room_service_id', 'bed_label', 'admitted_at'
  ]);
  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_bed_stay_id := (p_payload->>'bed_stay_id')::uuid;
  v_room_service_id := (p_payload->>'room_service_id')::uuid;
  v_bed_label := btrim(coalesce(p_payload->>'bed_label', ''));
  v_admitted_at := (p_payload->>'admitted_at')::timestamptz;

  if v_visit_id is null or v_bed_stay_id is null or v_room_service_id is null
     or v_bed_label = '' or length(v_bed_label) > 40 or v_admitted_at is null then
    raise exception 'invalid_content';
  end if;

  if v_admitted_at > now() + interval '5 minutes' then
    raise exception 'invalid_content';
  end if;

  select * into v_visit from public.visits where id = v_visit_id for update;
  if not found then
    raise exception 'visit_not_found';
  end if;
  if v_visit.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_visit.is_walk_in then
    raise exception 'invalid_content';
  end if;
  if v_visit.admitted_at is not null then
    raise exception 'already_admitted';
  end if;

  if v_visit.patient_id is not null and exists (
    select 1 from public.visits v
    where v.clinic_id = p_clinic_id
      and v.patient_id = v_visit.patient_id
      and v.id <> v_visit_id
      and v.admitted_at is not null
      and v.discharged_at is null
  ) then
    raise exception 'patient_already_admitted_elsewhere';
  end if;

  select * into v_service from public.services
  where id = v_room_service_id and clinic_id = p_clinic_id and category = 'room' and active = true;
  if not found then
    raise exception 'room_not_found';
  end if;
  if v_service.price is null then
    raise exception 'room_price_required';
  end if;

  select * into v_clinic from public.clinics where id = p_clinic_id;

  update public.visits
  set admitted_at = v_admitted_at,
      room_charge_rule = v_clinic.room_charge_rule,
      seq = p_seq
  where id = v_visit_id;

  insert into public.bed_stays (
    id, clinic_id, visit_id, room_service_id, bed_label,
    started_at, ended_at, price_per_night, created_by, created_at, seq
  ) values (
    v_bed_stay_id, p_clinic_id, v_visit_id, v_room_service_id, v_bed_label,
    v_admitted_at, null, v_service.price, p_staff_id, coalesce(p_created_at, now()), p_seq
  );
end;
$$;

revoke all on function public.op_visit_admit(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 5. visit.change_bed
create or replace function public.op_visit_change_bed(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit_id uuid;
  v_new_bed_stay_id uuid;
  v_room_service_id uuid;
  v_bed_label text;
  v_changed_at timestamptz;
  v_visit public.visits%rowtype;
  v_cur_bed public.bed_stays%rowtype;
  v_service public.services%rowtype;
begin
  perform public._assert_json_keys(p_payload, array[
    'visit_id', 'new_bed_stay_id', 'room_service_id', 'bed_label', 'changed_at'
  ]);
  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_new_bed_stay_id := (p_payload->>'new_bed_stay_id')::uuid;
  v_room_service_id := (p_payload->>'room_service_id')::uuid;
  v_bed_label := btrim(coalesce(p_payload->>'bed_label', ''));
  v_changed_at := (p_payload->>'changed_at')::timestamptz;

  if v_visit_id is null or v_new_bed_stay_id is null or v_room_service_id is null
     or v_bed_label = '' or length(v_bed_label) > 40 or v_changed_at is null then
    raise exception 'invalid_content';
  end if;

  if v_changed_at > now() + interval '5 minutes' then
    raise exception 'invalid_content';
  end if;

  select * into v_visit from public.visits where id = v_visit_id for update;
  if not found then
    raise exception 'visit_not_found';
  end if;
  if v_visit.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_visit.admitted_at is null then
    raise exception 'not_admitted';
  end if;
  if v_visit.discharged_at is not null then
    raise exception 'already_discharged';
  end if;

  select * into v_cur_bed from public.bed_stays
  where visit_id = v_visit_id and ended_at is null
  order by started_at desc
  limit 1
  for update;

  if not found then
    raise exception 'not_admitted';
  end if;
  if v_changed_at < v_cur_bed.started_at then
    raise exception 'invalid_content';
  end if;

  select * into v_service from public.services
  where id = v_room_service_id and clinic_id = p_clinic_id and category = 'room' and active = true;
  if not found then
    raise exception 'room_not_found';
  end if;
  if v_service.price is null then
    raise exception 'room_price_required';
  end if;

  -- Close current stay; if changed_at == started_at, ended_at = started_at marks it replaced
  update public.bed_stays
  set ended_at = v_changed_at,
      seq = p_seq
  where id = v_cur_bed.id;

  insert into public.bed_stays (
    id, clinic_id, visit_id, room_service_id, bed_label,
    started_at, ended_at, price_per_night, created_by, created_at, seq
  ) values (
    v_new_bed_stay_id, p_clinic_id, v_visit_id, v_room_service_id, v_bed_label,
    v_changed_at, null, v_service.price, p_staff_id, coalesce(p_created_at, now()), p_seq
  );
end;
$$;

revoke all on function public.op_visit_change_bed(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 6. visit.discharge
create or replace function public.op_visit_discharge(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_op_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit_id uuid;
  v_discharged_at timestamptz;
  v_visit public.visits%rowtype;
  v_clinic public.clinics%rowtype;
  v_cur_bed public.bed_stays%rowtype;
  v_stays_json jsonb;
  v_charges jsonb;
  v_line jsonb;
  v_item_id uuid;
  v_ns uuid := '8b2c4d6e-1f3a-4b5c-9d7e-0a1b2c3d4e5f'::uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'visit_id', 'discharged_at'
  ]);
  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_discharged_at := (p_payload->>'discharged_at')::timestamptz;

  if v_visit_id is null or v_discharged_at is null then
    raise exception 'invalid_content';
  end if;

  if v_discharged_at > now() + interval '5 minutes' then
    raise exception 'discharge_time_invalid';
  end if;

  select * into v_visit from public.visits where id = v_visit_id for update;
  if not found then
    raise exception 'visit_not_found';
  end if;
  if v_visit.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_visit.admitted_at is null then
    raise exception 'not_admitted';
  end if;
  if v_visit.discharged_at is not null then
    raise exception 'already_discharged';
  end if;

  select * into v_cur_bed from public.bed_stays
  where visit_id = v_visit_id and ended_at is null
  order by started_at desc
  limit 1
  for update;

  if found and v_discharged_at < v_cur_bed.started_at then
    raise exception 'discharge_time_invalid';
  end if;

  if found then
    update public.bed_stays
    set ended_at = v_discharged_at,
        seq = p_seq
    where id = v_cur_bed.id;
  end if;

  update public.visits
  set discharged_at = v_discharged_at,
      seq = p_seq
  where id = v_visit_id;

  select * into v_clinic from public.clinics where id = p_clinic_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id,
    'room_service_id', b.room_service_id,
    'room_name', coalesce(s.name, ''),
    'bed_label', b.bed_label,
    'started_at', b.started_at,
    'ended_at', b.ended_at,
    'price_per_night', b.price_per_night
  ) order by b.started_at asc), '[]'::jsonb)
  into v_stays_json
  from public.bed_stays b
  left join public.services s on s.id = b.room_service_id
  where b.visit_id = v_visit_id;

  v_charges := public._compute_room_charges(
    v_visit.admitted_at,
    v_discharged_at,
    coalesce(v_visit.room_charge_rule, v_clinic.room_charge_rule),
    v_clinic.time_zone,
    v_stays_json
  );

  for v_line in select value from jsonb_array_elements(v_charges->'lines')
  loop
    v_item_id := public._uuid_v5(v_ns, 'room:' || p_op_id::text || ':' || (v_line->>'bed_stay_id'));
    insert into public.bill_items (
      id, clinic_id, visit_id, kind, service_id, product_id,
      name, unit_name, unit_size, quantity, unit_price, amount,
      given_at, created_by, created_at, seq
    ) values (
      v_item_id,
      p_clinic_id,
      v_visit_id,
      'room',
      (v_line->>'room_service_id')::uuid,
      null,
      btrim(coalesce(v_line->>'room_name', 'Room') || case when coalesce(v_line->>'bed_label', '') <> '' then ', ' || (v_line->>'bed_label') else '' end),
      v_line->>'unit_name',
      1,
      (v_line->>'quantity')::integer,
      (v_line->>'unit_price')::integer,
      (v_line->>'amount')::integer,
      v_discharged_at,
      p_staff_id,
      coalesce(p_created_at, now()),
      p_seq
    );
  end loop;
end;
$$;

revoke all on function public.op_visit_discharge(uuid, uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 7. visit.undo_discharge
create or replace function public.op_visit_undo_discharge(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit_id uuid;
  v_reason text;
  v_visit public.visits%rowtype;
  v_last_bed public.bed_stays%rowtype;
begin
  perform public._assert_json_keys(p_payload, array[
    'visit_id', 'reason'
  ]);
  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_reason := btrim(coalesce(p_payload->>'reason', ''));

  if v_visit_id is null or v_reason = '' or length(v_reason) > 240 then
    raise exception 'invalid_content';
  end if;

  select * into v_visit from public.visits where id = v_visit_id for update;
  if not found then
    raise exception 'visit_not_found';
  end if;
  if v_visit.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_visit.admitted_at is null then
    raise exception 'not_admitted';
  end if;
  if v_visit.discharged_at is null then
    raise exception 'not_discharged';
  end if;

  if v_visit.patient_id is not null and exists (
    select 1 from public.visits v
    where v.clinic_id = p_clinic_id
      and v.patient_id = v_visit.patient_id
      and v.id <> v_visit_id
      and v.admitted_at is not null
      and v.discharged_at is null
  ) then
    raise exception 'patient_already_admitted_elsewhere';
  end if;

  -- Cancel active room items from the undone discharge
  update public.bill_items
  set cancelled_at = coalesce(p_created_at, now()),
      cancelled_by = p_staff_id,
      cancel_reason = 'Discharge undone: ' || v_reason,
      seq = p_seq
  where visit_id = v_visit_id
    and kind = 'room'
    and cancelled_at is null;

  -- Reopen last non-replaced bed stay
  select * into v_last_bed
  from public.bed_stays
  where visit_id = v_visit_id
    and (ended_at is null or ended_at > started_at)
  order by started_at desc
  limit 1
  for update;

  if found then
    update public.bed_stays
    set ended_at = null,
        seq = p_seq
    where id = v_last_bed.id;
  end if;

  update public.visits
  set discharged_at = null,
      seq = p_seq
  where id = v_visit_id;
end;
$$;

revoke all on function public.op_visit_undo_discharge(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 8. Update push_ops to dispatch Stage 6 ops & include Stage 6 reason codes
create or replace function public.push_ops(
  p_hospital_code text,
  p_ops jsonb,
  p_sent_at timestamptz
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
  v_device_clinic_id uuid;
  v_existing_clinic_id uuid;
  v_existing_result jsonb;
  v_new_seq bigint;
  v_res jsonb;
  v_results jsonb := '[]'::jsonb;
  v_sqlstate text;
  v_constraint text;
  v_err_msg text;
  v_err_hint text;
  v_reason text;
  v_detail text;
  v_clock_wrong boolean;
  v_op_index integer := 0;
  v_batch_now timestamptz := now();
  v_effective_created_at timestamptz;
begin
  if p_sent_at is null then
    raise exception 'sent_at_required' using errcode = '22004';
  end if;

  if p_ops is null or jsonb_typeof(p_ops) <> 'array' then
    raise exception 'ops_must_be_array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_ops) = 0 or jsonb_array_length(p_ops) > 50 then
    raise exception 'ops_batch_size_must_be_1_to_50' using errcode = '22023';
  end if;

  select * into v_ctx from public._require_active_clinic_staff(p_hospital_code);

  for v_op in select value from jsonb_array_elements(p_ops)
  loop
    v_op_index := v_op_index + 1;
    v_op_id := null;
    v_type := '';
    v_device_id := null;
    v_created_at := v_batch_now;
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
      if v_op_id is null or v_type = '' or v_payload is null or v_created_at is null then
        raise exception 'invalid_envelope';
      end if;
    exception when others then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'op_id', v_op->>'op_id',
        'status', 'rejected',
        'reason', 'invalid_envelope',
        'detail', 'envelope'
      ));
      continue;
    end;

    select o.clinic_id, o.result into v_existing_clinic_id, v_existing_result
    from public.ops o
    where o.id = v_op_id;

    if found then
      if v_existing_clinic_id = v_ctx.clinic_id then
        v_results := v_results || jsonb_build_array(v_existing_result);
      else
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'op_id', v_op_id,
          'status', 'rejected',
          'reason', 'op_id_in_use',
          'detail', 'other_hospital'
        ));
      end if;
      continue;
    end if;

    if v_type <> 'op.set_aside' and exists (
      select 1 from public.ops o
      where o.clinic_id = v_ctx.clinic_id
        and o.type = 'op.set_aside'
        and (o.content->>'refused_op_id') = v_op_id::text
    ) then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'op_id', v_op_id,
        'status', 'rejected',
        'reason', 'op_set_aside',
        'detail', v_type
      ));
      continue;
    end if;

    begin
      select d.clinic_id into v_device_clinic_id
      from public.devices d
      where d.id = v_device_id;

      if not found then
        raise exception 'unknown_device';
      end if;

      if v_device_clinic_id <> v_ctx.clinic_id then
        raise exception 'clinic_conflict';
      end if;

      select last_seq + 1 into v_new_seq
      from public.clinics c
      where c.id = v_ctx.clinic_id
      for update;

      if not public._staff_can(v_ctx.staff_id, v_type) then
        raise exception 'forbidden_role';
      end if;

      if v_type in (
        'dispense.record', 'dispense.return', 'bill.take_off_return',
        'stock.receive', 'stock.transfer', 'stock.give', 'stock.remove',
        'stock.count', 'stock.opening', 'product.save', 'barcode.link'
      ) and not ('pharmacy' = any(v_ctx.modules)) then
        raise exception 'module_disabled';
      end if;

      v_clock_wrong :=
        abs(extract(epoch from (v_batch_now - p_sent_at))) > 300
        or v_created_at > p_sent_at;
      v_effective_created_at := case
        when v_clock_wrong then v_batch_now + (v_op_index * interval '1 millisecond')
        else v_created_at
      end;

      update public.clinics
      set last_seq = v_new_seq
      where id = v_ctx.clinic_id;

      case v_type
        when 'patient.create' then
          perform public.op_patient_create(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'patient.update' then
          perform public.op_patient_update(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'visit.open' then
          perform public.op_visit_open(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'visit.move' then
          perform public.op_visit_move(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'visit.admit' then
          perform public.op_visit_admit(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'visit.change_bed' then
          perform public.op_visit_change_bed(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'visit.discharge' then
          perform public.op_visit_discharge(v_ctx.clinic_id, v_ctx.staff_id, v_op_id, v_new_seq, v_payload, v_effective_created_at);
        when 'visit.undo_discharge' then
          perform public.op_visit_undo_discharge(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'bill.add_items' then
          perform public.op_bill_add_items(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'bill.cancel_item' then
          perform public.op_bill_cancel_item(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'bill.take_off_return' then
          perform public.op_bill_take_off_return(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'bill.set_price' then
          perform public.op_bill_set_price(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'payment.record' then
          perform public.op_payment_record(v_ctx.clinic_id, v_ctx.staff_id, v_device_id, v_new_seq, v_payload, v_effective_created_at);
        when 'payment.refund' then
          perform public.op_payment_refund(v_ctx.clinic_id, v_ctx.staff_id, v_device_id, v_new_seq, v_payload, v_effective_created_at);
        when 'payment.correct' then
          perform public.op_payment_correct(v_ctx.clinic_id, v_ctx.staff_id, v_device_id, v_new_seq, v_payload, v_effective_created_at);
        when 'cash.close' then
          perform public.op_cash_close(v_ctx.clinic_id, v_ctx.staff_id, v_device_id, v_new_seq, v_payload, v_effective_created_at);
        when 'dispense.record' then
          perform public.op_dispense_record(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'dispense.return' then
          perform public.op_dispense_return(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.receive' then
          perform public.op_stock_receive(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.transfer' then
          perform public.op_stock_transfer(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.give' then
          perform public.op_stock_give(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.remove' then
          perform public.op_stock_remove(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.count' then
          perform public.op_stock_count(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.opening' then
          perform public.op_stock_opening(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'service.save' then
          perform public.op_service_save(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'product.save' then
          perform public.op_product_save(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'barcode.link' then
          perform public.op_barcode_link(v_ctx.clinic_id, v_ctx.staff_id, v_ctx.is_admin, v_new_seq, v_payload);
        when 'clinic.save' then
          perform public.op_clinic_save(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'op.set_aside' then
          perform public.op_set_aside(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        else
          raise exception 'unsupported_op';
      end case;

      if v_clock_wrong then
        insert into public.issues (
          clinic_id, kind, record_id, details, created_by, seq
        )
        values (
          v_ctx.clinic_id,
          'clock_wrong',
          v_device_id,
          jsonb_build_object(
            'sent_at', p_sent_at,
            'server_time', v_batch_now,
            'future_op', v_created_at > p_sent_at
          ),
          v_ctx.staff_id,
          v_new_seq
        )
        on conflict (clinic_id, record_id) where kind = 'clock_wrong' and resolved_at is null
        do nothing;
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

      perform realtime.send(
        jsonb_build_object('seq', v_new_seq),
        'clinic_change',
        'clinic:' || v_ctx.clinic_id::text,
        true
      );

      v_results := v_results || jsonb_build_array(v_res);
    exception when others then
      v_err_hint := null;
      get stacked diagnostics
        v_sqlstate = returned_sqlstate,
        v_constraint = constraint_name,
        v_err_msg = message_text,
        v_err_hint = pg_exception_hint;

      if not (left(v_sqlstate, 2) in ('22', '23') or v_sqlstate = 'P0001') then
        raise;
      end if;

      if v_err_msg in (
        'patient_not_found',
        'product_or_unit_not_found',
        'unknown_device',
        'visit_not_found',
        'payment_not_found',
        'bill_item_not_found',
        'service_not_found',
        'batch_not_found'
      ) then
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'op_id', v_op_id,
          'status', 'later',
          'reason', v_err_msg,
          'detail', v_type
        ));
        continue;
      end if;

      if v_err_msg in (
        'forbidden_role',
        'module_disabled',
        'unsupported_op',
        'invalid_envelope',
        'invalid_content',
        'missing_device',
        'number_in_use',
        'barcode_in_use',
        'op_id_in_use',
        'barcode_move_requires_admin',
        'clinic_conflict',
        'op_already_saved',
        'op_set_aside',
        'price_required',
        'price_already_set',
        'item_cancelled',
        'item_already_dispensed',
        'item_has_return_line',
        'return_exceeds_left',
        'invalid_payment_method',
        'refund_exceeds_payment',
        'payment_already_closed',
        'payment_not_owned',
        'nothing_to_close',
        'opening_already_exists',
        'already_admitted',
        'not_admitted',
        'already_discharged',
        'not_discharged',
        'discharge_time_invalid',
        'patient_already_admitted_elsewhere',
        'room_not_found',
        'room_price_required'
      ) then
        v_reason := v_err_msg;
        v_detail := nullif(v_err_hint, '');
      elsif v_sqlstate = '23505' then
        if v_constraint like '%patient_number%' or v_constraint like '%visit_number%' or v_constraint like '%receipt_number%' then
          v_reason := 'number_in_use';
          v_detail := v_constraint;
        elsif v_constraint like '%barcode%' then
          v_reason := 'barcode_in_use';
          v_detail := v_constraint;
        elsif v_constraint = 'ops_pkey' then
          v_reason := 'op_id_in_use';
          v_detail := v_constraint;
        else
          v_reason := 'invalid_content';
          v_detail := v_constraint;
        end if;
      else
        v_reason := 'invalid_content';
        v_detail := coalesce(nullif(v_constraint, ''), v_sqlstate);
      end if;

      v_res := jsonb_build_object(
        'op_id', v_op_id,
        'status', 'rejected',
        'reason', v_reason,
        'detail', coalesce(v_detail, v_type)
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
        select o.clinic_id, o.result into v_existing_clinic_id, v_existing_result
        from public.ops o
        where o.id = v_op_id;
        if found and v_existing_clinic_id = v_ctx.clinic_id then
          v_res := v_existing_result;
        else
          v_res := jsonb_build_object(
            'op_id', v_op_id,
            'status', 'rejected',
            'reason', 'op_id_in_use',
            'detail', 'other_hospital'
          );
        end if;
      end;

      v_results := v_results || jsonb_build_array(v_res);
    end;
  end loop;

  return v_results;
end;
$$;

revoke all on function public.push_ops(text, jsonb, timestamptz) from public, anon;
grant execute on function public.push_ops(text, jsonb, timestamptz) to authenticated;
