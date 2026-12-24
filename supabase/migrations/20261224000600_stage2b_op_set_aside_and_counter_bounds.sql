-- Stage 2 Part 2: op.set_aside, strict patient counter bounds (P-<digits>, <= 100,000),
-- and register_device restored number bound (<= 1,000 above next_device_number).

insert into public.role_permissions (role_code, action)
values ('admin', 'op.set_aside')
on conflict do nothing;

create index if not exists ops_clinic_set_aside_refused_idx
  on public.ops (clinic_id, ((content->>'refused_op_id')))
  where type = 'op.set_aside' and status = 'ok';

-- Bump patient counter only when patient_number matches P-<digits> and is <= 100,000 above the counter
create or replace function public._bump_patient_counter_from_number(
  p_clinic_id uuid,
  p_patient_number text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_digits text;
  v_num bigint;
begin
  v_digits := (regexp_match(p_patient_number, '^P-(\d{1,12})$'))[1];
  if v_digits is null then
    return;
  end if;
  v_num := v_digits::bigint;
  if v_num >= 1 then
    update public.clinics
    set next_patient_seq = v_num + 1
    where id = p_clinic_id
      and next_patient_seq <= v_num
      and v_num <= next_patient_seq + 100000;
  end if;
end;
$$;

revoke all on function public._bump_patient_counter_from_number(uuid, text) from public, anon, authenticated;

-- Admin op: set aside a refused op, storing its full details in ops and preventing later application
create or replace function public.op_set_aside(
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
  v_refused_op_id uuid;
  v_reason text;
  v_op_type text;
  v_op_content jsonb;
  v_maker_staff_id uuid;
  v_op_device_time timestamptz;
  v_maker_clinic_id uuid;
  v_existing_clinic_id uuid;
  v_existing_status text;
begin
  perform public._assert_json_keys(p_payload, array[
    'refused_op_id', 'reason', 'op_type', 'op_content', 'maker_staff_id', 'op_device_time'
  ]);

  v_refused_op_id := (p_payload->>'refused_op_id')::uuid;
  v_reason := btrim(coalesce(p_payload->>'reason', ''));
  v_op_type := btrim(coalesce(p_payload->>'op_type', ''));
  v_op_content := p_payload->'op_content';
  v_maker_staff_id := (p_payload->>'maker_staff_id')::uuid;
  v_op_device_time := (p_payload->>'op_device_time')::timestamptz;

  if v_refused_op_id is null
     or length(v_reason) < 1 or length(v_reason) > 240
     or length(v_op_type) < 1 or length(v_op_type) > 64
     or v_op_content is null or jsonb_typeof(v_op_content) <> 'object'
     or v_maker_staff_id is null
     or v_op_device_time is null
  then
    raise exception 'invalid_content';
  end if;

  select s.clinic_id into v_maker_clinic_id
  from public.staff s
  where s.id = v_maker_staff_id;

  if not found then
    raise exception 'invalid_content';
  end if;
  if v_maker_clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;

  select o.clinic_id, o.status into v_existing_clinic_id, v_existing_status
  from public.ops o
  where o.id = v_refused_op_id;

  if found then
    if v_existing_clinic_id <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;
    if v_existing_status = 'ok' then
      raise exception 'op_already_saved';
    end if;
  end if;
end;
$$;

revoke all on function public.op_set_aside(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

-- Update push_ops to dispatch op.set_aside and block later application of set-aside ops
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
  v_existing_clinic_id uuid;
  v_existing_result jsonb;
  v_new_seq bigint;
  v_res jsonb;
  v_results jsonb := '[]'::jsonb;
  v_sqlstate text;
  v_constraint text;
  v_err_msg text;
  v_reason text;
  v_detail text;
begin
  select * into v_ctx from public._require_active_clinic_staff(p_hospital_code);

  if p_sent_at is null then
    raise exception 'sent_at_required' using errcode = '22004';
  end if;

  if p_ops is null or jsonb_typeof(p_ops) <> 'array' then
    raise exception 'ops_must_be_array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_ops) = 0 or jsonb_array_length(p_ops) > 50 then
    raise exception 'ops_batch_size_must_be_1_to_50' using errcode = '22023';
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

    -- Fast idempotency / cross-clinic op_id check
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

    -- Subtransaction per op
    begin
      select c.last_seq + 1 into v_new_seq
      from public.clinics c
      where c.id = v_ctx.clinic_id
      for update;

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

      if v_device_id is null then
        raise exception 'missing_device';
      end if;

      if not exists (
        select 1 from public.devices d where d.id = v_device_id and d.clinic_id = v_ctx.clinic_id
      ) then
        raise exception 'unknown_device';
      end if;

      if exists (
        select 1 from public.ops sa
        where sa.clinic_id = v_ctx.clinic_id
          and sa.type = 'op.set_aside'
          and sa.status = 'ok'
          and sa.content->>'refused_op_id' = v_op_id::text
      ) then
        raise exception 'op_set_aside';
      end if;

      if not public._staff_can(v_ctx.staff_id, v_type) then
        raise exception 'forbidden_role';
      end if;

      if v_type in (
        'product.save', 'barcode.link', 'dispense.record', 'dispense.return',
        'stock.receive', 'stock.transfer', 'stock.count', 'stock.opening'
      ) and not ('pharmacy' = any(v_ctx.modules)) then
        raise exception 'module_disabled';
      end if;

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
        when 'op.set_aside' then
          perform public.op_set_aside(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        else
          raise exception 'unsupported_op';
      end case;

      -- Flag wrong computer clock at sending time (>5m skew OR op timestamp later than p_sent_at); max 1 open issue per device
      if abs(extract(epoch from (now() - p_sent_at))) > 300 or v_created_at > p_sent_at then
        insert into public.issues (
          clinic_id, kind, record_id, details, created_by, seq
        )
        values (
          v_ctx.clinic_id,
          'clock_wrong',
          v_device_id,
          jsonb_build_object(
            'sent_at', p_sent_at,
            'server_time', now(),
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
      get stacked diagnostics
        v_sqlstate = returned_sqlstate,
        v_constraint = constraint_name,
        v_err_msg = message_text;

      -- Transient / infrastructure failure: fail the whole push_ops batch cleanly so the client retries
      if not (left(v_sqlstate, 2) in ('22', '23') or v_sqlstate = 'P0001') then
        raise;
      end if;

      -- Missing restore dependency: reply 'later' without saving in ops
      if v_err_msg in ('patient_not_found', 'product_or_unit_not_found', 'unknown_device') then
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'op_id', v_op_id,
          'status', 'later',
          'reason', v_err_msg,
          'detail', v_type
        ));
        continue;
      end if;

      -- Map permanent rejection reason cleanly without leaking patient data
      v_detail := coalesce(nullif(v_constraint, ''), v_type);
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
        'op_set_aside'
      ) then
        v_reason := v_err_msg;
      elsif v_sqlstate = '23505' then
        if v_constraint = 'patients_clinic_id_patient_number_key' then
          v_reason := 'number_in_use';
          v_detail := 'patient_number';
        elsif v_constraint = 'product_barcodes_clinic_active_code_uidx' then
          v_reason := 'barcode_in_use';
          v_detail := 'product_barcodes';
        elsif v_constraint like '%_pkey' then
          v_reason := 'clinic_conflict';
        else
          v_reason := 'invalid_content';
        end if;
      else
        v_reason := 'invalid_content';
      end if;

      v_res := jsonb_build_object(
        'op_id', v_op_id,
        'status', 'rejected',
        'reason', v_reason,
        'detail', v_detail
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

-- Update register_device to refuse restored device numbers > 1,000 above counter
create or replace function public.register_device(
  p_hospital_code text,
  p_label text,
  p_department text,
  p_device_id uuid default null,
  p_device_number integer default null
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
  v_next_dev integer;
  v_existing_by_id public.devices%rowtype;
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

  if (p_device_id is null) <> (p_device_number is null) then
    raise exception 'invalid_device_restore_params';
  end if;

  select next_device_number, last_seq + 1
  into v_next_dev, v_new_seq
  from public.clinics
  where id = v_ctx.clinic_id
  for update;

  if p_device_id is not null then
    if p_device_number < 1 or p_device_number > v_next_dev + 1000 then
      raise exception 'invalid_device_restore_params';
    end if;

    select * into v_existing_by_id
    from public.devices
    where id = p_device_id;

    if found then
      if v_existing_by_id.clinic_id <> v_ctx.clinic_id
         or v_existing_by_id.device_number <> p_device_number
      then
        raise exception 'device_conflict';
      end if;

      update public.clinics
      set next_device_number = greatest(v_next_dev, p_device_number + 1),
          last_seq = v_new_seq
      where id = v_ctx.clinic_id;

      update public.devices
      set label = v_label,
          department = v_dept,
          last_seen = now(),
          seq = v_new_seq
      where id = p_device_id
      returning * into v_device;
    else
      if exists (
        select 1 from public.devices d
        where d.clinic_id = v_ctx.clinic_id
          and d.device_number = p_device_number
      ) then
        raise exception 'device_number_in_use';
      end if;

      update public.clinics
      set next_device_number = greatest(v_next_dev, p_device_number + 1),
          last_seq = v_new_seq
      where id = v_ctx.clinic_id;

      insert into public.devices (
        id, clinic_id, device_number, label, department, created_by, seq
      )
      values (
        p_device_id, v_ctx.clinic_id, p_device_number, v_label, v_dept, v_ctx.staff_id, v_new_seq
      )
      returning * into v_device;
    end if;
  else
    v_dev_num := v_next_dev;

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
  end if;

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || v_ctx.clinic_id::text,
    true
  );

  return to_jsonb(v_device);
end;
$$;

revoke all on function public.register_device(text, text, text, uuid, integer) from public, anon;
grant execute on function public.register_device(text, text, text, uuid, integer) to authenticated;
