-- Stage 7: Reports activity log index, issue.resolve op, and read_activity_log RPC

-- 1. Add touched_record_ids to ops for fast indexed "About" filtering
alter table public.ops
  add column if not exists touched_record_ids uuid[] not null default '{}';

create or replace function public._safe_uuid(p_text text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_text is null or btrim(p_text) = '' then
    return null;
  end if;
  return btrim(p_text)::uuid;
exception when others then
  return null;
end;
$$;

revoke all on function public._safe_uuid(text) from public, anon, authenticated;

create or replace function public._extract_op_touched_ids(
  p_type text,
  p_payload jsonb
)
returns uuid[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ids uuid[] := '{}';
  v_key text;
  v_u uuid;
  v_elem jsonb;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return '{}';
  end if;

  -- Common top-level uuid fields across all ops
  foreach v_key in array array[
    'id', 'patient_id', 'target_patient_id', 'visit_id', 'bill_item_id',
    'payment_id', 'corrects_payment_id', 'correction_payment_id', 'new_payment_id',
    'document_id', 'dispense_id', 'product_id', 'unit_id', 'service_id',
    'room_service_id', 'bed_stay_id', 'new_bed_stay_id', 'batch_id',
    'issue_id', 'refused_op_id', 'staff_id', 'target_staff_id'
  ]
  loop
    v_u := public._safe_uuid(p_payload->>v_key);
    if v_u is not null then
      v_ids := array_append(v_ids, v_u);
    end if;
  end loop;

  -- Arrays of records: items, lines, units, payment_ids
  if jsonb_typeof(p_payload->'items') = 'array' then
    for v_elem in select value from jsonb_array_elements(p_payload->'items')
    loop
      if jsonb_typeof(v_elem) = 'object' then
        foreach v_key in array array['id', 'service_id', 'product_id', 'bill_item_id']
        loop
          v_u := public._safe_uuid(v_elem->>v_key);
          if v_u is not null then
            v_ids := array_append(v_ids, v_u);
          end if;
        end loop;
      end if;
    end loop;
  end if;

  if jsonb_typeof(p_payload->'lines') = 'array' then
    for v_elem in select value from jsonb_array_elements(p_payload->'lines')
    loop
      if jsonb_typeof(v_elem) = 'object' then
        foreach v_key in array array['id', 'product_id', 'batch_id', 'bill_item_id', 'dispense_id', 'movement_id']
        loop
          v_u := public._safe_uuid(v_elem->>v_key);
          if v_u is not null then
            v_ids := array_append(v_ids, v_u);
          end if;
        end loop;
      end if;
    end loop;
  end if;

  if jsonb_typeof(p_payload->'payment_ids') = 'array' then
    for v_elem in select value from jsonb_array_elements(p_payload->'payment_ids')
    loop
      if jsonb_typeof(v_elem) = 'string' then
        v_u := public._safe_uuid(v_elem #>> '{}');
        if v_u is not null then
          v_ids := array_append(v_ids, v_u);
        end if;
      end if;
    end loop;
  end if;

  -- Deduplicate while preserving non-null UUIDs
  if array_length(v_ids, 1) is null then
    return '{}';
  end if;

  return (
    select coalesce(array_agg(distinct x), '{}')
    from unnest(v_ids) as x
    where x is not null
  );
end;
$$;

revoke all on function public._extract_op_touched_ids(text, jsonb) from public, anon, authenticated;

-- Backfill existing ops once
update public.ops
set touched_record_ids = public._extract_op_touched_ids(type, content)
where array_length(touched_record_ids, 1) is null;

-- Indexes starting with clinic_id for fast activity log queries
create index if not exists ops_clinic_device_time_idx
  on public.ops (clinic_id, device_time desc, id desc);

create index if not exists ops_clinic_staff_time_idx
  on public.ops (clinic_id, staff_id, device_time desc, id desc);

create index if not exists ops_touched_record_ids_gin_idx
  on public.ops using gin (touched_record_ids);

-- 2. issue.resolve op (Admin only: mark checked or open again)
create or replace function public.op_issue_resolve(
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
  v_issue_id uuid;
  v_resolved boolean;
  v_issue public.issues%rowtype;
begin
  perform public._assert_json_keys(p_payload, array['issue_id', 'resolved']);
  v_issue_id := (p_payload->>'issue_id')::uuid;
  if jsonb_typeof(p_payload->'resolved') <> 'boolean' then
    raise exception 'invalid_content';
  end if;
  v_resolved := (p_payload->>'resolved')::boolean;

  if v_issue_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_issue from public.issues where id = v_issue_id for update;
  if not found then
    raise exception 'issue_not_found';
  end if;
  if v_issue.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;

  update public.issues
  set resolved_at = case when v_resolved then coalesce(p_created_at, now()) else null end,
      resolved_by = case when v_resolved then p_staff_id else null end,
      seq = p_seq
  where id = v_issue_id;
end;
$$;

revoke all on function public.op_issue_resolve(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 3. Update push_ops to handle issue.resolve & populate touched_record_ids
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
  v_touched_ids uuid[];
begin
  if p_sent_at is null then
    raise exception 'sent_at_required' using errcode = '22004';
  end if;

  select * into v_ctx from public._require_active_clinic_staff(p_hospital_code);

  if p_ops is null or jsonb_typeof(p_ops) <> 'array' then
    raise exception 'ops_must_be_array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_ops) = 0 or jsonb_array_length(p_ops) > 50 then
    raise exception 'ops_batch_size_must_be_1_to_50' using errcode = '22023';
  end if;

  for v_op in select value from jsonb_array_elements(p_ops)
  loop
    v_op_index := v_op_index + 1;
    v_op_id := null;
    v_type := '';
    v_device_id := null;
    v_created_at := v_batch_now;
    v_payload := '{}'::jsonb;
    v_touched_ids := '{}';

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

    v_touched_ids := public._extract_op_touched_ids(v_type, v_payload);

    begin
      if v_device_id is null then
        raise exception 'missing_device';
      end if;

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
        when 'issue.resolve' then
          perform public.op_issue_resolve(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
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
        seq, status, reason, result, touched_record_ids
      )
      values (
        v_op_id, v_ctx.clinic_id, v_type, v_payload, v_ctx.staff_id, v_device_id, v_created_at,
        v_new_seq, 'ok', null, v_res, v_touched_ids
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
        'batch_not_found',
        'issue_not_found'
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
          seq, status, reason, result, touched_record_ids
        )
        values (
          v_op_id, v_ctx.clinic_id, v_type, v_payload, v_ctx.staff_id, v_device_id, v_created_at,
          0, 'rejected', v_reason, v_res, v_touched_ids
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

-- 4. read_activity_log RPC (Viewer & Admin only, sanitized human-readable fields only)
create or replace function public.read_activity_log(
  p_hospital_code text,
  p_date date default null,
  p_staff_id uuid default null,
  p_record_ids uuid[] default null,
  p_before_time timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ctx record;
  v_time_zone text;
  v_limit integer := greatest(1, least(50, coalesce(p_limit, 50)));
  v_rows jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_count integer := 0;
  v_rec record;
  v_summary jsonb;
  v_visit_id uuid;
  v_visit_num text;
  v_patient_id uuid;
  v_patient_name text;
  v_item_count integer;
  v_line_count integer;
  v_product_name text;
  v_service_name text;
  v_issue_kind text;
  v_room_name text;
  v_target_staff_name text;
begin
  select * into v_ctx from public._require_active_clinic_staff(p_hospital_code);

  if not public._staff_can(v_ctx.staff_id, 'ops.read') then
    raise exception 'forbidden_role';
  end if;

  select c.time_zone into v_time_zone
  from public.clinics c
  where c.id = v_ctx.clinic_id;
  v_time_zone := coalesce(nullif(btrim(v_time_zone), ''), 'Africa/Douala');

  for v_rec in
    select
      o.id,
      o.type,
      o.content,
      o.staff_id,
      o.device_id,
      o.device_time,
      coalesce(s.full_name, '') as staff_name,
      coalesce(d.label, '') as device_label
    from public.ops o
    left join public.staff s on s.id = o.staff_id and s.clinic_id = v_ctx.clinic_id
    left join public.devices d on d.id = o.device_id and d.clinic_id = v_ctx.clinic_id
    where o.clinic_id = v_ctx.clinic_id
      and o.status = 'ok'
      and (p_date is null or (o.device_time at time zone v_time_zone)::date = p_date)
      and (p_staff_id is null or o.staff_id = p_staff_id)
      and (
        p_record_ids is null
        or array_length(p_record_ids, 1) is null
        or o.touched_record_ids && p_record_ids
      )
      and (
        p_before_time is null
        or o.device_time < p_before_time
        or (o.device_time = p_before_time and p_before_id is not null and o.id < p_before_id)
      )
    order by o.device_time desc, o.id desc
    limit v_limit + 1
  loop
    v_count := v_count + 1;
    if v_count > v_limit then
      v_has_more := true;
      exit;
    end if;

    v_summary := '{}'::jsonb;
    v_visit_id := null;
    v_visit_num := null;
    v_patient_id := null;
    v_patient_name := null;
    v_item_count := null;
    v_line_count := null;
    v_product_name := null;
    v_service_name := null;
    v_issue_kind := null;
    v_room_name := null;
    v_target_staff_name := null;

    -- Resolve visit & patient safely for the caller's hospital only
    v_visit_id := public._safe_uuid(v_rec.content->>'visit_id');
    if v_visit_id is null and v_rec.type = 'visit.open' then
      v_visit_id := public._safe_uuid(v_rec.content->>'id');
    end if;
    if v_visit_id is not null then
      select v.visit_number, v.patient_id into v_visit_num, v_patient_id
      from public.visits v
      where v.id = v_visit_id and v.clinic_id = v_ctx.clinic_id;
    end if;
    if v_patient_id is null then
      v_patient_id := public._safe_uuid(coalesce(v_rec.content->>'patient_id', v_rec.content->>'target_patient_id'));
    end if;
    if v_patient_id is null and v_rec.type in ('patient.create', 'patient.update') then
      v_patient_id := public._safe_uuid(v_rec.content->>'id');
    end if;
    if v_patient_id is not null then
      select p.full_name into v_patient_name
      from public.patients p
      where p.id = v_patient_id and p.clinic_id = v_ctx.clinic_id;
    end if;
    if v_patient_name is null and v_rec.type = 'patient.create' then
      v_patient_name := nullif(btrim(coalesce(v_rec.content->>'full_name', '')), '');
    end if;

    if jsonb_typeof(v_rec.content->'items') = 'array' then
      v_item_count := jsonb_array_length(v_rec.content->'items');
    end if;
    if jsonb_typeof(v_rec.content->'lines') = 'array' then
      v_line_count := jsonb_array_length(v_rec.content->'lines');
    end if;

    if v_rec.type in ('product.save', 'barcode.link') then
      select pr.name into v_product_name
      from public.products pr
      where pr.id = public._safe_uuid(coalesce(v_rec.content->>'product_id', v_rec.content->>'id'))
        and pr.clinic_id = v_ctx.clinic_id;
      if v_product_name is null then
        v_product_name := nullif(btrim(coalesce(v_rec.content->>'name', '')), '');
      end if;
    end if;

    if v_rec.type = 'service.save' then
      v_service_name := nullif(btrim(coalesce(v_rec.content->>'name', '')), '');
    end if;

    if v_rec.type in ('visit.admit', 'visit.change_bed') then
      select sv.name into v_room_name
      from public.services sv
      where sv.id = public._safe_uuid(v_rec.content->>'room_service_id')
        and sv.clinic_id = v_ctx.clinic_id;
    end if;

    if v_rec.type = 'issue.resolve' then
      select i.kind into v_issue_kind
      from public.issues i
      where i.id = public._safe_uuid(v_rec.content->>'issue_id')
        and i.clinic_id = v_ctx.clinic_id;
    end if;

    if v_rec.type like 'staff.%' then
      select ts.full_name into v_target_staff_name
      from public.staff ts
      where ts.id = public._safe_uuid(coalesce(v_rec.content->>'staff_id', v_rec.content->>'target_staff_id'))
        and ts.clinic_id = v_ctx.clinic_id;
      if v_target_staff_name is null then
        v_target_staff_name := nullif(btrim(coalesce(v_rec.content->>'full_name', '')), '');
      end if;
    end if;

    -- Build strictly sanitized summary (never raw content, never passwords)
    v_summary := jsonb_strip_nulls(jsonb_build_object(
      'patient_name', v_patient_name,
      'patient_number', case when v_rec.type = 'patient.create' then v_rec.content->>'patient_number' else null end,
      'visit_number', coalesce(v_visit_num, case when v_rec.type = 'visit.open' then v_rec.content->>'visit_number' else null end),
      'is_emergency', case when v_rec.type = 'visit.open' then (v_rec.content->>'is_emergency')::boolean else null end,
      'is_walk_in', case when v_rec.type = 'visit.open' then (v_rec.content->>'is_walk_in')::boolean else null end,
      'receipt_number', coalesce(v_rec.content->>'receipt_number', v_rec.content->>'new_receipt_number', v_rec.content->>'correction_receipt_number'),
      'amount', case
        when v_rec.type in ('payment.record', 'payment.refund') then (v_rec.content->>'amount')::numeric
        when v_rec.type = 'payment.correct' then (v_rec.content->>'new_amount')::numeric
        when v_rec.type = 'cash.close' then (v_rec.content->>'counted_cash')::numeric
        when v_rec.type = 'bill.set_price' then (v_rec.content->>'unit_price')::numeric
        else null
      end,
      'method', coalesce(v_rec.content->>'method', nullif(v_rec.content->>'new_method', '')),
      'item_count', v_item_count,
      'line_count', v_line_count,
      'product_name', v_product_name,
      'service_name', v_service_name,
      'room_name', v_room_name,
      'bed_label', nullif(btrim(coalesce(v_rec.content->>'bed_label', '')), ''),
      'department', nullif(btrim(coalesce(v_rec.content->>'department', '')), ''),
      'location', nullif(btrim(coalesce(v_rec.content->>'location', '')), ''),
      'supplier', nullif(btrim(coalesce(v_rec.content->>'supplier', '')), ''),
      'issue_kind', v_issue_kind,
      'resolved', case when v_rec.type = 'issue.resolve' then (v_rec.content->>'resolved')::boolean else null end,
      'target_staff_name', v_target_staff_name,
      'refused_op_type', case when v_rec.type = 'op.set_aside' then v_rec.content->>'refused_op_type' else null end,
      'reason', case when v_rec.type in ('bill.cancel_item', 'payment.refund', 'payment.correct', 'dispense.return', 'visit.undo_discharge', 'stock.remove') then nullif(btrim(coalesce(v_rec.content->>'reason', '')), '') else null end
    ));

    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'id', v_rec.id,
      'type', v_rec.type,
      'device_time', v_rec.device_time,
      'staff_id', v_rec.staff_id,
      'staff_name', v_rec.staff_name,
      'device_id', v_rec.device_id,
      'device_label', v_rec.device_label,
      'summary', v_summary
    ));
  end loop;

  return jsonb_build_object(
    'rows', v_rows,
    'has_more', v_has_more
  );
end;
$$;

revoke all on function public.read_activity_log(text, date, uuid, uuid[], timestamptz, uuid, integer) from public, anon;
grant execute on function public.read_activity_log(text, date, uuid, uuid[], timestamptz, uuid, integer) to authenticated;
