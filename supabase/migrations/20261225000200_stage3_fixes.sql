-- Stage 3 review fixes:
-- 1) op_patient_create preserves computer's saved created_at when clock is valid,
--    and uses ordered server timestamps when computer clock is flagged wrong.
-- 2) op_barcode_link refuses moving an active barcode from another active product,
--    returning barcode_in_use with the owning product name in hint -> ops.detail.

create or replace function public.op_patient_create(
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
    raise exception 'invalid_content';
  end if;
  if v_sex not in ('male', 'female', 'unknown') then
    raise exception 'invalid_content';
  end if;

  if exists (
    select 1 from public.patients p where p.id = v_id and p.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.patients (
    id, clinic_id, patient_number, full_name, phone, sex,
    birth_date, birth_date_is_estimated, is_unknown_patient,
    address, next_of_kin, created_by, created_at, seq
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
    coalesce(p_created_at, now()),
    p_seq
  );

  perform public._bump_patient_counter_from_number(p_clinic_id, v_patient_number);
end;
$$;

revoke all on function public.op_patient_create(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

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
  v_owner_name text;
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
    raise exception 'invalid_content';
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
      raise exception 'clinic_conflict';
    end if;

    if (not v_active)
       or v_existing.product_id <> v_product_id
       or v_existing.unit_id <> v_unit_id
       or v_existing.code <> v_code
    then
      if not p_is_admin then
        raise exception 'barcode_move_requires_admin';
      end if;
    end if;

    if v_active then
      select * into v_conflict
      from public.product_barcodes pb
      where pb.clinic_id = p_clinic_id
        and pb.code = v_code
        and pb.active = true
        and pb.id <> v_id;

      if found then
        if v_conflict.product_id <> v_product_id then
          select btrim(p.name || coalesce(' ' || nullif(btrim(p.strength), ''), ''))
          into v_owner_name
          from public.products p
          where p.id = v_conflict.product_id
            and p.clinic_id = p_clinic_id
            and p.active = true;
          if found then
            raise exception 'barcode_in_use' using hint = v_owner_name;
          end if;
          if not p_is_admin then
            raise exception 'barcode_move_requires_admin';
          end if;
          update public.product_barcodes
          set active = false,
              seq = p_seq
          where id = v_conflict.id;
        else
          if v_conflict.unit_id <> v_unit_id and not p_is_admin then
            raise exception 'barcode_move_requires_admin';
          end if;
          update public.product_barcodes
          set active = false,
              seq = p_seq
          where id = v_conflict.id;
        end if;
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
      raise exception 'barcode_move_requires_admin';
    end if;
  end if;

  if v_active then
    select * into v_conflict
    from public.product_barcodes pb
    where pb.clinic_id = p_clinic_id
      and pb.code = v_code
      and pb.active = true;

    if found then
      if v_conflict.product_id <> v_product_id then
        select btrim(p.name || coalesce(' ' || nullif(btrim(p.strength), ''), ''))
        into v_owner_name
        from public.products p
        where p.id = v_conflict.product_id
          and p.clinic_id = p_clinic_id
          and p.active = true;

        if found then
          raise exception 'barcode_in_use' using hint = v_owner_name;
        end if;
        if not p_is_admin then
          raise exception 'barcode_move_requires_admin';
        end if;
        update public.product_barcodes
        set active = false,
            seq = p_seq
        where id = v_conflict.id;
      else
        if v_conflict.unit_id <> v_unit_id and not p_is_admin then
          raise exception 'barcode_move_requires_admin';
        end if;
        update public.product_barcodes
        set active = false,
            seq = p_seq
        where id = v_conflict.id;
      end if;
    end if;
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
  v_err_hint text;
  v_reason text;
  v_detail text;
  v_clock_wrong boolean;
  v_op_index integer := 0;
  v_batch_now timestamptz := now();
  v_effective_created_at timestamptz;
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
        if v_reason = 'barcode_in_use' and nullif(btrim(coalesce(v_err_hint, '')), '') is not null then
          v_detail := left(btrim(v_err_hint), 240);
        end if;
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
