-- New Layout #12-#14: Wire price_lists and staff_requests into push_ops, pull_changes,
-- and mpg_remove_sample_clinic. Also guard cash_handover_receiver/enabled in op_clinic_save.

-- 1. Guard cash_handover_enabled / cash_handover_receiver changes inside op_clinic_save:
--    when more than 1 active office person exists, changing those settings creates a
--    waiting price_lists row (kind = 'cash_receiver') instead of applying immediately!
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
  v_prev_enabled boolean;
  v_next_enabled boolean;
  v_prev_from timestamptz;
  v_prev_receiver text;
  v_next_receiver text;
  v_keep_enabled boolean;
  v_keep_receiver text;
  v_active_office integer;
  v_pl_status text;
begin
  perform public._assert_json_keys(p_payload, array[
    'name', 'short_name', 'logo', 'main_colour', 'phone', 'address',
    'receipt_footer', 'paper_width', 'default_language',
    'unpaid_dispensing', 'room_charge_rule', 'expiry_warning_days',
    'cash_handover_enabled', 'cash_handover_receiver'
  ]);

  if p_payload ? 'logo' and jsonb_typeof(p_payload->'logo') <> 'null' then
    v_logo := p_payload->>'logo';
    if v_logo !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' or length(v_logo) > 72000 then
      raise exception 'invalid_content';
    end if;
  else
    v_logo := null;
  end if;

  select cash_handover_enabled, cash_handover_from, cash_handover_receiver
  into v_prev_enabled, v_prev_from, v_prev_receiver
  from public.clinics
  where id = p_clinic_id;

  v_next_enabled := case
    when p_payload ? 'cash_handover_enabled' then coalesce((p_payload->>'cash_handover_enabled')::boolean, v_prev_enabled)
    else v_prev_enabled
  end;

  v_next_receiver := case
    when p_payload ? 'cash_handover_receiver' then btrim(coalesce(p_payload->>'cash_handover_receiver', v_prev_receiver))
    else v_prev_receiver
  end;
  if v_next_receiver not in ('accountant', 'treasurer', 'both') then
    raise exception 'invalid_content';
  end if;

  if v_next_enabled is distinct from v_prev_enabled or v_next_receiver is distinct from v_prev_receiver then
    v_active_office := public._count_active_office_people(p_clinic_id);
    if v_active_office <= 1 then
      v_keep_enabled := v_next_enabled;
      v_keep_receiver := v_next_receiver;
      v_pl_status := 'one_person';
    else
      v_keep_enabled := v_prev_enabled;
      v_keep_receiver := v_prev_receiver;
      v_pl_status := 'waiting';
    end if;

    insert into public.price_lists (
      id, clinic_id, kind, status, items, note,
      entered_by, entered_at, decided_by, decided_at,
      created_by, created_at, seq
    )
    values (
      gen_random_uuid(),
      p_clinic_id,
      'cash_receiver',
      v_pl_status,
      jsonb_build_array(jsonb_build_object(
        'target_type', 'cash_receiver',
        'target_id', null,
        'name', 'Cash handover receiver',
        'old_value', jsonb_build_object('enabled', v_prev_enabled, 'receiver', v_prev_receiver),
        'new_value', jsonb_build_object('enabled', v_next_enabled, 'receiver', v_next_receiver)
      )),
      'Cash handover setting change',
      p_staff_id, now(),
      case when v_pl_status = 'waiting' then null else p_staff_id end,
      case when v_pl_status = 'waiting' then null else now() end,
      p_staff_id, now(), p_seq
    );
  else
    v_keep_enabled := v_prev_enabled;
    v_keep_receiver := v_prev_receiver;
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
      cash_handover_enabled = v_keep_enabled,
      cash_handover_receiver = v_keep_receiver,
      cash_handover_from = case
        when v_keep_enabled and not v_prev_enabled then now()
        else v_prev_from
      end,
      seq = p_seq
  where id = p_clinic_id;
end;
$$;
revoke all on function public.op_clinic_save(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

-- 2. Updated push_ops dispatching all price_list.* and staff_request.* ops + reason whitelist
create or replace function public.push_ops(
  p_hospital_code text,
  p_ops jsonb,
  p_sent_at timestamptz default null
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
        'stock.receive', 'stock.transfer', 'stock.request', 'stock.close_request',
        'stock.fix_delivery', 'stock.give', 'stock.remove',
        'stock.count', 'stock.opening', 'product.save', 'product.add', 'barcode.link'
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
        when 'cash.receive' then
          perform public.op_cash_receive(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'pharmacy.close_shift' then
          perform public.op_pharmacy_close_shift(v_ctx.clinic_id, v_ctx.staff_id, v_device_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.confirm_transfer' then
          perform public.op_stock_confirm_transfer(v_ctx.clinic_id, v_ctx.staff_id, v_device_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.check' then
          perform public.op_stock_check(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'dispense.record' then
          perform public.op_dispense_record(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'dispense.return' then
          perform public.op_dispense_return(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.receive' then
          perform public.op_stock_receive(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.fix_delivery' then
          perform public.op_stock_fix_delivery(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.transfer' then
          perform public.op_stock_transfer(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.request' then
          perform public.op_stock_request(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'stock.close_request' then
          perform public.op_stock_close_request(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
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
        when 'product.add' then
          perform public.op_product_add(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'barcode.link' then
          perform public.op_barcode_link(v_ctx.clinic_id, v_ctx.staff_id, v_ctx.is_admin, v_new_seq, v_payload);
        when 'clinic.save' then
          perform public.op_clinic_save(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'issue.resolve' then
          perform public.op_issue_resolve(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'op.set_aside' then
          perform public.op_set_aside(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'price_list.enter' then
          perform public.op_price_list_enter(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'price_list.confirm' then
          perform public.op_price_list_confirm(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'price_list.refuse' then
          perform public.op_price_list_refuse(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'price_list.take_back' then
          perform public.op_price_list_take_back(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'price_list.let_count' then
          perform public.op_price_list_let_count(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'staff_request.ask' then
          perform public.op_staff_request_ask(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'staff_request.approve' then
          perform public.op_staff_request_approve(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'staff_request.refuse' then
          perform public.op_staff_request_refuse(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'staff_request.keep' then
          perform public.op_staff_request_keep(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'staff_request.undo' then
          perform public.op_staff_request_undo(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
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
        'issue_not_found',
        'closing_not_found',
        'request_not_found'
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
        'bill_has_payments',
        'products_only_for_pharmacist',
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
        'room_price_required',
        'own_closing_forbidden',
        'own_transfer_forbidden',
        'own_work_forbidden',
        'document_not_found',
        'confirmed_payment_use_refund',
        'reason_required',
        'product_already_exists',
        'already_decided',
        'not_owner',
        'too_early',
        'simple_roles_only',
        'request_already_answered',
        'cannot_change_own_roles',
        'cannot_reset_office_password'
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

-- 3. Updated pull_changes including price_lists and staff_requests (excluded from store_phone)
create or replace function public.pull_changes(
  p_hospital_code text,
  p_since_seq bigint default 0,
  p_limit integer default 1000,
  p_device_id uuid default null,
  p_device_kind text default null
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
  v_is_store_phone boolean := false;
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

  if p_device_id is not null then
    select (d.device_kind = 'store_phone') into v_is_store_phone
    from public.devices d
    where d.id = p_device_id and d.clinic_id = v_ctx.clinic_id;
    v_is_store_phone := coalesce(v_is_store_phone, false);
  end if;
  if btrim(coalesce(p_device_kind, '')) = 'store_phone' then
    v_is_store_phone := true;
  end if;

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
    (select 'patients'::text, t.seq, to_jsonb(t) from public.patients t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'visits'::text, t.seq, to_jsonb(t) from public.visits t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'services'::text, t.seq, to_jsonb(t) from public.services t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'products'::text, t.seq, to_jsonb(t) from public.products t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'product_units'::text, t.seq, to_jsonb(t) from public.product_units t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'product_barcodes'::text, t.seq, to_jsonb(t) from public.product_barcodes t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'bed_stays'::text, t.seq, to_jsonb(t) from public.bed_stays t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'bill_items'::text, t.seq, to_jsonb(t) from public.bill_items t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'cash_closings'::text, t.seq, to_jsonb(t) from public.cash_closings t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'cash_handovers'::text, t.seq, to_jsonb(t) from public.cash_handovers t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'pharmacy_shifts'::text, t.seq, to_jsonb(t) from public.pharmacy_shifts t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'payments'::text, t.seq, to_jsonb(t) from public.payments t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'payment_requests'::text, t.seq, (to_jsonb(t) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(t.phone)) from public.payment_requests t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'batches'::text, t.seq, to_jsonb(t) from public.batches t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_documents'::text, t.seq, to_jsonb(t) from public.stock_documents t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_requests'::text, t.seq, to_jsonb(t) from public.stock_requests t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_count_lines'::text, t.seq, to_jsonb(t) from public.stock_count_lines t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_checks'::text, t.seq, to_jsonb(t) from public.stock_checks t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'dispenses'::text, t.seq, to_jsonb(t) from public.dispenses t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_movements'::text, t.seq, to_jsonb(t) from public.stock_movements t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_levels'::text, t.seq, to_jsonb(t) from public.stock_levels t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'issues'::text, t.seq, to_jsonb(t) from public.issues t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'price_lists'::text, t.seq, to_jsonb(t) from public.price_lists t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'staff_requests'::text, t.seq, to_jsonb(t) from public.staff_requests t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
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
    select 'patients', t.seq, to_jsonb(t) from public.patients t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'visits', t.seq, to_jsonb(t) from public.visits t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'services', t.seq, to_jsonb(t) from public.services t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'products', t.seq, to_jsonb(t) from public.products t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'product_units', t.seq, to_jsonb(t) from public.product_units t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'product_barcodes', t.seq, to_jsonb(t) from public.product_barcodes t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'bed_stays', t.seq, to_jsonb(t) from public.bed_stays t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'bill_items', t.seq, to_jsonb(t) from public.bill_items t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'cash_closings', t.seq, to_jsonb(t) from public.cash_closings t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'cash_handovers', t.seq, to_jsonb(t) from public.cash_handovers t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'pharmacy_shifts', t.seq, to_jsonb(t) from public.pharmacy_shifts t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'payments', t.seq, to_jsonb(t) from public.payments t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'payment_requests', t.seq, (to_jsonb(t) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(t.phone)) from public.payment_requests t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'batches', t.seq, to_jsonb(t) from public.batches t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_documents', t.seq, to_jsonb(t) from public.stock_documents t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_requests', t.seq, to_jsonb(t) from public.stock_requests t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_count_lines', t.seq, to_jsonb(t) from public.stock_count_lines t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_checks', t.seq, to_jsonb(t) from public.stock_checks t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'dispenses', t.seq, to_jsonb(t) from public.dispenses t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_movements', t.seq, to_jsonb(t) from public.stock_movements t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_levels', t.seq, to_jsonb(t) from public.stock_levels t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'issues', t.seq, to_jsonb(t) from public.issues t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'price_lists', t.seq, to_jsonb(t) from public.price_lists t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'staff_requests', t.seq, to_jsonb(t) from public.staff_requests t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq;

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
revoke all on function public.pull_changes(text, bigint, integer, uuid, text) from public, anon;
grant execute on function public.pull_changes(text, bigint, integer, uuid, text) to authenticated;

-- 4. Update mpg_remove_sample_clinic so new tables are emptied cleanly
create or replace function public.mpg_remove_sample_clinic(p_clinic_code text)
returns void
language plpgsql
security definer
set search_path = ''
set statement_timeout = '120s'
as $$
declare
  v_clinic_id uuid;
  v_is_sample boolean;
begin
  select id, is_sample into v_clinic_id, v_is_sample
  from public.clinics
  where code = p_clinic_code;

  if not found then
    return;
  end if;

  if not v_is_sample then
    raise exception 'cannot_delete_non_sample_clinic';
  end if;

  perform set_config('app.allow_clinic_purge', 'on', true);

  update public.payment_requests
  set payment_id = null
  where clinic_id = v_clinic_id
    and payment_id is not null;

  update public.payments
  set payment_request_id = null
  where clinic_id = v_clinic_id
    and payment_request_id is not null;

  delete from public.staff_requests where clinic_id = v_clinic_id;
  delete from public.price_lists where clinic_id = v_clinic_id;
  delete from public.stock_checks where clinic_id = v_clinic_id;
  delete from public.stock_count_lines where clinic_id = v_clinic_id;
  delete from public.pharmacy_shifts where clinic_id = v_clinic_id;
  delete from public.stock_requests where clinic_id = v_clinic_id;
  delete from public.cash_handovers where clinic_id = v_clinic_id;
  delete from public.stock_movements where clinic_id = v_clinic_id;
  delete from public.stock_levels where clinic_id = v_clinic_id;
  delete from public.dispenses where clinic_id = v_clinic_id;
  delete from public.stock_documents where clinic_id = v_clinic_id;
  delete from public.batches where clinic_id = v_clinic_id;
  delete from public.payment_requests where clinic_id = v_clinic_id;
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
