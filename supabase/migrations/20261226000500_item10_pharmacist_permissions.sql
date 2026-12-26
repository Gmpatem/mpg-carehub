-- Item 10: Pharmacist permissions (patient.create, bill.add_items, bill.cancel_item)
-- and server-side product-only / unpaid-only guards when caller lacks cashier role.

insert into public.role_permissions (role_code, action)
values
  ('pharmacist', 'patient.create'),
  ('pharmacist', 'bill.add_items'),
  ('pharmacist', 'bill.cancel_item')
on conflict do nothing;

-- op_visit_open: a pharmacist without cashier role may open an ordinary visit,
-- a walk-in, and an emergency, but every item must be a product.
create or replace function public.op_visit_open(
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
  v_patient_id uuid;
  v_visit_number text;
  v_opened_at timestamptz;
  v_is_walk_in boolean;
  v_buyer_name text;
  v_is_emergency boolean;
  v_items jsonb;
  v_patient_obj jsonb;
  v_patient_clinic uuid;
  v_has_cashier boolean;
  v_visit public.visits%rowtype;
  v_pat_id uuid;
  v_pat_num text;
  v_pat_name text;
  v_pat_sex text;
  v_pat_phone text;
  v_pat_birth date;
  v_pat_est boolean;
  v_pat_unknown boolean;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'patient_id', 'visit_number', 'opened_at',
    'is_walk_in', 'buyer_name', 'is_emergency', 'items', 'patient'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_patient_id := nullif(btrim(coalesce(p_payload->>'patient_id', '')), '')::uuid;
  v_visit_number := btrim(coalesce(p_payload->>'visit_number', ''));
  v_opened_at := (p_payload->>'opened_at')::timestamptz;
  v_is_walk_in := coalesce((p_payload->>'is_walk_in')::boolean, false);
  v_buyer_name := nullif(btrim(coalesce(p_payload->>'buyer_name', '')), '');
  v_is_emergency := coalesce((p_payload->>'is_emergency')::boolean, false);
  v_items := coalesce(p_payload->'items', '[]'::jsonb);
  v_patient_obj := p_payload->'patient';

  if v_id is null
     or v_visit_number = '' or length(v_visit_number) > 32
     or v_opened_at is null
     or (v_buyer_name is not null and length(v_buyer_name) > 160)
     or jsonb_typeof(v_items) <> 'array'
     or jsonb_array_length(v_items) > 100
  then
    raise exception 'invalid_content';
  end if;

  if v_is_walk_in and (v_patient_id is not null or v_is_emergency or v_patient_obj is not null) then
    raise exception 'invalid_content';
  end if;

  if not v_is_walk_in and v_patient_id is null then
    raise exception 'invalid_content';
  end if;

  if not v_is_walk_in and v_buyer_name is not null then
    raise exception 'invalid_content';
  end if;

  select exists (
    select 1 from public.staff s
    where s.id = p_staff_id
      and 'cashier' = any(s.roles)
  ) into v_has_cashier;

  if not v_has_cashier and jsonb_array_length(v_items) > 0 then
    if exists (
      select 1
      from jsonb_array_elements(v_items) as elem
      where coalesce(elem->>'kind', '') <> 'product'
    ) then
      raise exception 'products_only_for_pharmacist';
    end if;
  end if;

  -- Optional inline unknown placeholder patient (emergency + unknown patient only)
  if v_patient_obj is not null and jsonb_typeof(v_patient_obj) <> 'null' then
    if not v_is_emergency or jsonb_typeof(v_patient_obj) <> 'object' then
      raise exception 'invalid_content';
    end if;

    perform public._assert_json_keys(v_patient_obj, array[
      'id', 'patient_number', 'full_name', 'phone', 'sex',
      'birth_date', 'birth_date_is_estimated', 'is_unknown_patient'
    ]);

    v_pat_id := (v_patient_obj->>'id')::uuid;
    v_pat_num := btrim(coalesce(v_patient_obj->>'patient_number', ''));
    v_pat_name := btrim(coalesce(v_patient_obj->>'full_name', ''));
    v_pat_sex := btrim(coalesce(v_patient_obj->>'sex', 'unknown'));
    v_pat_phone := nullif(btrim(coalesce(v_patient_obj->>'phone', '')), '');
    v_pat_birth := nullif(btrim(coalesce(v_patient_obj->>'birth_date', '')), '')::date;
    v_pat_est := coalesce((v_patient_obj->>'birth_date_is_estimated')::boolean, false);
    v_pat_unknown := coalesce((v_patient_obj->>'is_unknown_patient')::boolean, false);

    if not v_pat_unknown
       or v_pat_id is null
       or v_pat_id <> v_patient_id
       or v_pat_num = '' or length(v_pat_num) > 32
       or v_pat_name = '' or length(v_pat_name) > 200
       or v_pat_sex not in ('male', 'female', 'unknown')
    then
      raise exception 'invalid_content';
    end if;

    if exists (
      select 1 from public.patients p where p.id = v_pat_id and p.clinic_id <> p_clinic_id
    ) then
      raise exception 'clinic_conflict';
    end if;

    insert into public.patients (
      id, clinic_id, patient_number, full_name, phone, sex,
      birth_date, birth_date_is_estimated, is_unknown_patient,
      created_by, created_at, seq
    )
    values (
      v_pat_id, p_clinic_id, v_pat_num, v_pat_name, v_pat_phone, v_pat_sex,
      v_pat_birth, v_pat_est, true,
      p_staff_id, coalesce(p_created_at, now()), p_seq
    );

    perform public._bump_patient_counter_from_number(p_clinic_id, v_pat_num);
  elsif v_patient_id is not null then
    select p.clinic_id into v_patient_clinic
    from public.patients p
    where p.id = v_patient_id;

    if not found then
      raise exception 'patient_not_found';
    end if;
    if v_patient_clinic <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;
  end if;

  if exists (
    select 1 from public.visits v where v.id = v_id and v.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.visits (
    id, clinic_id, patient_id, visit_number, opened_at,
    is_walk_in, buyer_name, is_emergency,
    created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_patient_id, v_visit_number, v_opened_at,
    v_is_walk_in, v_buyer_name, v_is_emergency,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  )
  returning * into v_visit;

  perform public._bump_visit_counter_from_number(p_clinic_id, v_visit_number);

  if jsonb_array_length(v_items) > 0 then
    perform public._insert_bill_items(p_clinic_id, p_staff_id, p_seq, v_visit, v_items, p_created_at);
  end if;
end;
$$;

revoke all on function public.op_visit_open(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- op_bill_add_items: a pharmacist without cashier role may add products only.
create or replace function public.op_bill_add_items(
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
  v_items jsonb;
  v_visit public.visits%rowtype;
  v_has_cashier boolean;
begin
  perform public._assert_json_keys(p_payload, array[
    'visit_id', 'items'
  ]);

  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_items := p_payload->'items';

  if v_visit_id is null
     or v_items is null
     or jsonb_typeof(v_items) <> 'array'
     or jsonb_array_length(v_items) = 0
     or jsonb_array_length(v_items) > 100
  then
    raise exception 'invalid_content';
  end if;

  select exists (
    select 1 from public.staff s
    where s.id = p_staff_id
      and 'cashier' = any(s.roles)
  ) into v_has_cashier;

  if not v_has_cashier then
    if exists (
      select 1
      from jsonb_array_elements(v_items) as elem
      where coalesce(elem->>'kind', '') <> 'product'
    ) then
      raise exception 'products_only_for_pharmacist';
    end if;
  end if;

  select * into v_visit
  from public.visits v
  where v.id = v_visit_id;

  if not found then
    raise exception 'visit_not_found';
  end if;
  if v_visit.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;

  perform public._insert_bill_items(p_clinic_id, p_staff_id, p_seq, v_visit, v_items, p_created_at);
end;
$$;

revoke all on function public.op_bill_add_items(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- op_bill_cancel_item: a pharmacist without cashier role may cancel only a product
-- that was not given out, on a bill with no payments.
create or replace function public.op_bill_cancel_item(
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
  v_item_id uuid;
  v_reason text;
  v_item public.bill_items%rowtype;
  v_net_dispensed integer;
  v_has_cashier boolean;
begin
  perform public._assert_json_keys(p_payload, array[
    'bill_item_id', 'reason'
  ]);

  v_item_id := (p_payload->>'bill_item_id')::uuid;
  v_reason := btrim(coalesce(p_payload->>'reason', ''));

  if v_item_id is null or length(v_reason) < 1 or length(v_reason) > 240 then
    raise exception 'invalid_content';
  end if;

  select * into v_item
  from public.bill_items bi
  where bi.id = v_item_id
  for update;

  if not found then
    raise exception 'bill_item_not_found';
  end if;
  if v_item.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_item.cancelled_at is not null then
    raise exception 'item_cancelled';
  end if;
  if v_item.takes_back_item_id is not null then
    raise exception 'item_has_return_line';
  end if;
  if exists (
    select 1 from public.bill_items bi2
    where bi2.clinic_id = p_clinic_id
      and bi2.takes_back_item_id = v_item_id
      and bi2.cancelled_at is null
  ) then
    raise exception 'item_has_return_line';
  end if;

  select exists (
    select 1 from public.staff s
    where s.id = p_staff_id
      and 'cashier' = any(s.roles)
  ) into v_has_cashier;

  if not v_has_cashier then
    if v_item.kind <> 'product' then
      raise exception 'products_only_for_pharmacist';
    end if;
    if exists (
      select 1 from public.payments p
      where p.clinic_id = p_clinic_id
        and p.visit_id = v_item.visit_id
    ) then
      raise exception 'bill_has_payments';
    end if;
  end if;

  select coalesce(
    sum(case when d.kind = 'dispense' then d.quantity else -d.quantity end),
    0
  )::integer
  into v_net_dispensed
  from public.dispenses d
  where d.clinic_id = p_clinic_id
    and d.bill_item_id = v_item_id;

  if v_net_dispensed > 0 then
    raise exception 'item_already_dispensed';
  end if;

  update public.bill_items
  set cancelled_at = coalesce(p_created_at, now()),
      cancelled_by = p_staff_id,
      cancel_reason = v_reason,
      seq = p_seq
  where id = v_item_id
    and clinic_id = p_clinic_id;
end;
$$;

revoke all on function public.op_bill_cancel_item(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- Update push_ops reason whitelist to include bill_has_payments and products_only_for_pharmacist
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

revoke all on function public.push_ops(text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.push_ops(text, jsonb, timestamptz) to authenticated;
