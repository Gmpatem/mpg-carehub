-- Stage 4: Cashier server schema & 9 transactional op handlers

-- 1. Schema additions on cash_closings and issues
alter table public.cash_closings
  add column if not exists corrections_by_method jsonb not null default '{}'::jsonb;

alter table public.issues
  drop constraint if exists issues_kind_check,
  add constraint issues_kind_check check (
    kind in (
      'stock_below_zero',
      'dispensed_twice',
      'overpaid',
      'payment_changed_twice',
      'clock_wrong'
    )
  );

-- Supporting indexes starting with clinic_id
create index if not exists dispenses_clinic_id_bill_item_idx
  on public.dispenses (clinic_id, bill_item_id);

create index if not exists payments_clinic_id_corrects_idx
  on public.payments (clinic_id, corrects_payment_id)
  where corrects_payment_id is not null;

create index if not exists payments_clinic_id_open_closing_idx
  on public.payments (clinic_id, created_by, device_id)
  where closing_id is null;

-- 2. Visit counter bumper (matches patient counter rules: ^V-<digits>$, <= 100,000 ahead)
create or replace function public._bump_visit_counter_from_number(
  p_clinic_id uuid,
  p_visit_number text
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
  v_digits := (regexp_match(p_visit_number, '^V-(\d{1,12})$'))[1];
  if v_digits is null then
    return;
  end if;
  v_num := v_digits::bigint;
  if v_num >= 1 then
    update public.clinics
    set next_visit_seq = v_num + 1
    where id = p_clinic_id
      and next_visit_seq <= v_num
      and v_num <= next_visit_seq + 100000;
  end if;
end;
$$;

revoke all on function public._bump_visit_counter_from_number(uuid, text) from public, anon, authenticated;

-- 3. Shared bill item validator & inserter (used by op_visit_open and op_bill_add_items)
create or replace function public._insert_bill_items(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_visit public.visits,
  p_items jsonb,
  p_created_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_id uuid;
  v_kind text;
  v_service_id uuid;
  v_product_id uuid;
  v_name text;
  v_unit_name text;
  v_unit_size integer;
  v_quantity integer;
  v_unit_price bigint;
  v_amount bigint;
  v_given_at timestamptz;
  v_service_clinic uuid;
  v_product_clinic uuid;
  v_allow_unpriced boolean;
  v_expected_amount bigint;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_content';
  end if;

  v_allow_unpriced :=
    p_visit.is_emergency
    or (p_visit.admitted_at is not null and p_visit.discharged_at is null)
    or p_visit.admitted_at is not null;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    perform public._assert_json_keys(v_item, array[
      'id', 'kind', 'service_id', 'product_id',
      'name', 'unit_name', 'unit_size', 'quantity',
      'unit_price', 'amount', 'given_at'
    ]);

    v_id := (v_item->>'id')::uuid;
    v_kind := btrim(coalesce(v_item->>'kind', ''));
    v_service_id := nullif(btrim(coalesce(v_item->>'service_id', '')), '')::uuid;
    v_product_id := nullif(btrim(coalesce(v_item->>'product_id', '')), '')::uuid;
    v_name := btrim(coalesce(v_item->>'name', ''));
    v_unit_name := btrim(coalesce(v_item->>'unit_name', ''));

    if v_id is null
       or v_kind not in ('service', 'product')
       or v_name = '' or length(v_name) > 200
       or v_unit_name = '' or length(v_unit_name) > 60
    then
      raise exception 'invalid_content';
    end if;

    if jsonb_typeof(v_item->'unit_size') <> 'number' or (v_item->'unit_size')::text ~ '\.' then
      raise exception 'invalid_content';
    end if;
    if jsonb_typeof(v_item->'quantity') <> 'number' or (v_item->'quantity')::text ~ '\.' then
      raise exception 'invalid_content';
    end if;

    v_unit_size := (v_item->>'unit_size')::integer;
    v_quantity := (v_item->>'quantity')::integer;
    if v_unit_size < 1 or v_quantity < 1 then
      raise exception 'invalid_content';
    end if;

    if (v_item->'unit_price') is null or jsonb_typeof(v_item->'unit_price') = 'null' then
      v_unit_price := null;
    elsif jsonb_typeof(v_item->'unit_price') <> 'number' or (v_item->'unit_price')::text ~ '\.' then
      raise exception 'invalid_content';
    else
      v_unit_price := (v_item->>'unit_price')::bigint;
      if v_unit_price < 0 or v_unit_price > 2147483647 then
        raise exception 'invalid_content';
      end if;
    end if;

    if (v_item->'amount') is null or jsonb_typeof(v_item->'amount') = 'null' then
      v_amount := null;
    elsif jsonb_typeof(v_item->'amount') <> 'number' or (v_item->'amount')::text ~ '\.' then
      raise exception 'invalid_content';
    else
      v_amount := (v_item->>'amount')::bigint;
      if v_amount < 0 or v_amount > 2147483647 then
        raise exception 'invalid_content';
      end if;
    end if;

    if v_unit_price is null then
      if v_amount is not null then
        raise exception 'invalid_content';
      end if;
      if not v_allow_unpriced then
        raise exception 'price_required';
      end if;
    else
      v_expected_amount := v_quantity::bigint * v_unit_price;
      if v_amount is null or v_expected_amount <> v_amount or v_amount > 2147483647 then
        raise exception 'invalid_content';
      end if;
    end if;

    v_given_at := nullif(btrim(coalesce(v_item->>'given_at', '')), '')::timestamptz;

    if p_visit.is_walk_in and v_kind <> 'product' then
      raise exception 'invalid_content';
    end if;

    if v_kind = 'service' then
      if v_service_id is null or v_product_id is not null or v_unit_size <> 1 then
        raise exception 'invalid_content';
      end if;

      select s.clinic_id into v_service_clinic
      from public.services s
      where s.id = v_service_id;

      if not found then
        raise exception 'service_not_found';
      end if;
      if v_service_clinic <> p_clinic_id then
        raise exception 'clinic_conflict';
      end if;
    else
      if v_product_id is null or v_service_id is not null then
        raise exception 'invalid_content';
      end if;

      select p.clinic_id into v_product_clinic
      from public.products p
      where p.id = v_product_id;

      if not found then
        raise exception 'product_or_unit_not_found';
      end if;
      if v_product_clinic <> p_clinic_id then
        raise exception 'clinic_conflict';
      end if;
      -- Accept the copied unit_name and unit_size even if the product unit was later renamed.
    end if;

    if exists (
      select 1 from public.bill_items bi where bi.id = v_id and bi.clinic_id <> p_clinic_id
    ) then
      raise exception 'clinic_conflict';
    end if;

    insert into public.bill_items (
      id, clinic_id, visit_id, kind, service_id, product_id,
      name, unit_name, unit_size, quantity, unit_price, amount,
      given_at, created_by, created_at, seq
    )
    values (
      v_id, p_clinic_id, p_visit.id, v_kind, v_service_id, v_product_id,
      v_name, v_unit_name, v_unit_size, v_quantity,
      v_unit_price::integer, v_amount::integer,
      v_given_at, p_staff_id, coalesce(p_created_at, now()), p_seq
    );
  end loop;
end;
$$;

revoke all on function public._insert_bill_items(uuid, uuid, bigint, public.visits, jsonb, timestamptz) from public, anon, authenticated;

-- 4. op_visit_open
create or replace function public.op_visit_open(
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
  v_patient_id uuid;
  v_visit_number text;
  v_opened_at timestamptz;
  v_is_walk_in boolean;
  v_buyer_name text;
  v_is_emergency boolean;
  v_items jsonb;
  v_patient_clinic uuid;
  v_has_cashier boolean;
  v_visit public.visits%rowtype;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'patient_id', 'visit_number', 'opened_at',
    'is_walk_in', 'buyer_name', 'is_emergency', 'items'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_patient_id := nullif(btrim(coalesce(p_payload->>'patient_id', '')), '')::uuid;
  v_visit_number := btrim(coalesce(p_payload->>'visit_number', ''));
  v_opened_at := (p_payload->>'opened_at')::timestamptz;
  v_is_walk_in := coalesce((p_payload->>'is_walk_in')::boolean, false);
  v_buyer_name := nullif(btrim(coalesce(p_payload->>'buyer_name', '')), '');
  v_is_emergency := coalesce((p_payload->>'is_emergency')::boolean, false);
  v_items := coalesce(p_payload->'items', '[]'::jsonb);

  if v_id is null
     or v_visit_number = '' or length(v_visit_number) > 32
     or v_opened_at is null
     or (v_buyer_name is not null and length(v_buyer_name) > 160)
     or jsonb_typeof(v_items) <> 'array'
     or jsonb_array_length(v_items) > 100
  then
    raise exception 'invalid_content';
  end if;

  if v_is_walk_in and (v_patient_id is not null or v_is_emergency) then
    raise exception 'invalid_content';
  end if;

  if not v_is_walk_in and v_patient_id is null then
    raise exception 'invalid_content';
  end if;

  if not v_is_walk_in and v_buyer_name is not null then
    raise exception 'invalid_content';
  end if;

  -- A pharmacist without cashier role may only open an emergency visit for a real/unknown patient
  select exists (
    select 1 from public.staff s
    where s.id = p_staff_id
      and 'cashier' = any(s.roles)
  ) into v_has_cashier;

  if not v_has_cashier and not v_is_emergency then
    raise exception 'forbidden_role';
  end if;

  if v_patient_id is not null then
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

-- 5. op_visit_move
create or replace function public.op_visit_move(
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
  v_visit_id uuid;
  v_target_patient_id uuid;
  v_visit public.visits%rowtype;
  v_target_patient public.patients%rowtype;
  v_source_unknown boolean := false;
begin
  perform public._assert_json_keys(p_payload, array[
    'visit_id', 'target_patient_id'
  ]);

  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_target_patient_id := (p_payload->>'target_patient_id')::uuid;
  if v_visit_id is null or v_target_patient_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_visit
  from public.visits v
  where v.id = v_visit_id
  for update;

  if not found then
    raise exception 'visit_not_found';
  end if;
  if v_visit.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;

  select * into v_target_patient
  from public.patients p
  where p.id = v_target_patient_id;

  if not found then
    raise exception 'patient_not_found';
  end if;
  if v_target_patient.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_target_patient.is_unknown_patient then
    raise exception 'invalid_content';
  end if;

  if not v_visit.is_walk_in and v_visit.patient_id is not null then
    if v_visit.patient_id = v_target_patient_id then
      update public.visits
      set seq = p_seq
      where id = v_visit_id and clinic_id = p_clinic_id;
      return;
    end if;

    select p.is_unknown_patient into v_source_unknown
    from public.patients p
    where p.id = v_visit.patient_id and p.clinic_id = p_clinic_id;

    if not coalesce(v_source_unknown, false) then
      raise exception 'invalid_content';
    end if;
  end if;

  update public.visits
  set patient_id = v_target_patient_id,
      is_walk_in = false,
      buyer_name = null,
      seq = p_seq
  where id = v_visit_id
    and clinic_id = p_clinic_id;
end;
$$;

revoke all on function public.op_visit_move(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

-- 6. op_bill_add_items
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

-- 7. op_bill_cancel_item
create or replace function public.op_bill_cancel_item(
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
  v_item_id uuid;
  v_reason text;
  v_item public.bill_items%rowtype;
  v_net_dispensed integer;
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

-- 8. op_bill_set_price
create or replace function public.op_bill_set_price(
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
  v_item_id uuid;
  v_unit_price bigint;
  v_amount bigint;
  v_item public.bill_items%rowtype;
begin
  perform public._assert_json_keys(p_payload, array[
    'bill_item_id', 'unit_price'
  ]);

  v_item_id := (p_payload->>'bill_item_id')::uuid;
  if v_item_id is null
     or (p_payload->'unit_price') is null
     or jsonb_typeof(p_payload->'unit_price') <> 'number'
     or (p_payload->'unit_price')::text ~ '\.'
  then
    raise exception 'invalid_content';
  end if;

  v_unit_price := (p_payload->>'unit_price')::bigint;
  if v_unit_price < 0 or v_unit_price > 2147483647 then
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
  if v_item.unit_price is not null then
    raise exception 'price_already_set';
  end if;

  v_amount := v_item.quantity::bigint * v_unit_price;
  if v_amount > 2147483647 then
    raise exception 'invalid_content';
  end if;

  update public.bill_items
  set unit_price = v_unit_price::integer,
      amount = v_amount::integer,
      seq = p_seq
  where id = v_item_id
    and clinic_id = p_clinic_id;
end;
$$;

revoke all on function public.op_bill_set_price(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

-- 9. op_payment_record
create or replace function public.op_payment_record(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_device_id uuid,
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
  v_visit_id uuid;
  v_receipt_number text;
  v_kind text;
  v_method text;
  v_amount bigint;
  v_reference text;
  v_taken_at timestamptz;
  v_clinic public.clinics%rowtype;
  v_visit public.visits%rowtype;
  v_total bigint;
  v_paid bigint;
  v_balance bigint;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'visit_id', 'receipt_number', 'kind', 'method',
    'amount', 'reference', 'taken_at'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_receipt_number := btrim(coalesce(p_payload->>'receipt_number', ''));
  v_kind := btrim(coalesce(p_payload->>'kind', ''));
  v_method := btrim(coalesce(p_payload->>'method', ''));
  v_reference := nullif(btrim(coalesce(p_payload->>'reference', '')), '');
  v_taken_at := (p_payload->>'taken_at')::timestamptz;

  if v_id is null
     or v_visit_id is null
     or v_receipt_number = '' or length(v_receipt_number) > 40
     or v_kind not in ('payment', 'deposit')
     or v_method = '' or length(v_method) > 40
     or (v_reference is not null and length(v_reference) > 120)
     or v_taken_at is null
     or (p_payload->'amount') is null
     or jsonb_typeof(p_payload->'amount') <> 'number'
     or (p_payload->'amount')::text ~ '\.'
  then
    raise exception 'invalid_content';
  end if;

  v_amount := (p_payload->>'amount')::bigint;
  if v_amount <= 0 or v_amount > 2147483647 then
    raise exception 'invalid_content';
  end if;

  select * into v_clinic
  from public.clinics c
  where c.id = p_clinic_id;

  if not (v_method = any(v_clinic.payment_methods)) then
    raise exception 'invalid_payment_method';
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

  if exists (
    select 1 from public.payments p where p.id = v_id and p.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.payments (
    id, clinic_id, visit_id, receipt_number, kind, method,
    amount, reference, corrects_payment_id, reason,
    taken_at, device_id, closing_id, created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_visit_id, v_receipt_number, v_kind, v_method,
    v_amount::integer, v_reference, null, null,
    v_taken_at, p_device_id, null, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  -- Overpaid check when patient is not currently admitted
  if v_visit.admitted_at is null or v_visit.discharged_at is not null then
    select coalesce(sum(bi.amount), 0)::bigint into v_total
    from public.bill_items bi
    where bi.clinic_id = p_clinic_id
      and bi.visit_id = v_visit_id
      and bi.cancelled_at is null
      and bi.amount is not null;

    select coalesce(sum(p.amount), 0)::bigint into v_paid
    from public.payments p
    where p.clinic_id = p_clinic_id
      and p.visit_id = v_visit_id;

    v_balance := v_total - v_paid;
    if v_balance < 0 then
      insert into public.issues (
        clinic_id, kind, record_id, details, created_by, seq
      )
      values (
        p_clinic_id,
        'overpaid',
        v_id,
        jsonb_build_object(
          'visit_id', v_visit_id,
          'receipt_number', v_receipt_number,
          'amount', v_amount,
          'balance', v_balance
        ),
        p_staff_id,
        p_seq
      );
    end if;
  end if;
end;
$$;

revoke all on function public.op_payment_record(uuid, uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 10. op_payment_refund
create or replace function public.op_payment_refund(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_device_id uuid,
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
  v_visit_id uuid;
  v_corrects_id uuid;
  v_receipt_number text;
  v_amount bigint;
  v_reason text;
  v_taken_at timestamptz;
  v_method text;
  v_clinic public.clinics%rowtype;
  v_orig public.payments%rowtype;
  v_already_refunded bigint;
  v_already_corrected boolean;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'visit_id', 'corrects_payment_id', 'receipt_number',
    'method', 'amount', 'reason', 'taken_at'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_corrects_id := (p_payload->>'corrects_payment_id')::uuid;
  v_receipt_number := btrim(coalesce(p_payload->>'receipt_number', ''));
  v_method := nullif(btrim(coalesce(p_payload->>'method', '')), '');
  v_reason := btrim(coalesce(p_payload->>'reason', ''));
  v_taken_at := (p_payload->>'taken_at')::timestamptz;

  if v_id is null
     or v_visit_id is null
     or v_corrects_id is null
     or v_receipt_number = '' or length(v_receipt_number) > 40
     or length(v_reason) < 1 or length(v_reason) > 240
     or v_taken_at is null
     or (p_payload->'amount') is null
     or jsonb_typeof(p_payload->'amount') <> 'number'
     or (p_payload->'amount')::text ~ '\.'
  then
    raise exception 'invalid_content';
  end if;

  v_amount := (p_payload->>'amount')::bigint;
  if v_amount <= 0 or v_amount > 2147483647 then
    raise exception 'invalid_content';
  end if;

  select * into v_orig
  from public.payments p
  where p.id = v_corrects_id
  for update;

  if not found then
    raise exception 'payment_not_found';
  end if;
  if v_orig.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_orig.visit_id <> v_visit_id or v_orig.kind not in ('payment', 'deposit') then
    raise exception 'invalid_content';
  end if;

  if v_amount > v_orig.amount then
    raise exception 'refund_exceeds_payment';
  end if;

  if v_method is null then
    v_method := v_orig.method;
  else
    select * into v_clinic
    from public.clinics c
    where c.id = p_clinic_id;

    if not found or not (v_method = any(v_clinic.payment_methods)) then
      raise exception 'invalid_payment_method';
    end if;
  end if;

  if exists (
    select 1 from public.payments p where p.id = v_id and p.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  select
    coalesce(sum(case when p.kind = 'refund' then -p.amount::bigint else 0 end), 0),
    exists (
      select 1 from public.payments c
      where c.clinic_id = p_clinic_id
        and c.corrects_payment_id = v_orig.id
        and c.kind = 'correction'
    )
  into v_already_refunded, v_already_corrected
  from public.payments p
  where p.clinic_id = p_clinic_id
    and p.corrects_payment_id = v_orig.id;

  insert into public.payments (
    id, clinic_id, visit_id, receipt_number, kind, method,
    amount, reference, corrects_payment_id, reason,
    taken_at, device_id, closing_id, created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_visit_id, v_receipt_number, 'refund', v_method,
    (-v_amount)::integer, null, v_orig.id, v_reason,
    v_taken_at, p_device_id, null, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  if v_already_corrected or (v_already_refunded + v_amount) > v_orig.amount then
    insert into public.issues (
      clinic_id, kind, record_id, details, created_by, seq
    )
    values (
      p_clinic_id,
      'payment_changed_twice',
      v_orig.id,
      jsonb_build_object(
        'visit_id', v_visit_id,
        'payment_id', v_id,
        'corrects_payment_id', v_orig.id,
        'receipt_number', v_receipt_number,
        'original_amount', v_orig.amount,
        'already_refunded', v_already_refunded,
        'already_corrected', v_already_corrected,
        'amount', v_amount
      ),
      p_staff_id,
      p_seq
    );
  end if;
end;
$$;

revoke all on function public.op_payment_refund(uuid, uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 11. op_payment_correct
create or replace function public.op_payment_correct(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_device_id uuid,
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
  v_corrects_id uuid;
  v_correction_id uuid;
  v_correction_receipt text;
  v_new_payment_id uuid;
  v_new_receipt text;
  v_new_method text;
  v_new_amount bigint;
  v_new_reference text;
  v_reason text;
  v_clinic public.clinics%rowtype;
  v_orig public.payments%rowtype;
  v_already_changed boolean;
begin
  perform public._assert_json_keys(p_payload, array[
    'visit_id', 'corrects_payment_id',
    'correction_payment_id', 'correction_receipt_number',
    'new_payment_id', 'new_receipt_number',
    'new_method', 'new_amount', 'new_reference', 'reason'
  ]);

  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_corrects_id := (p_payload->>'corrects_payment_id')::uuid;
  v_correction_id := (p_payload->>'correction_payment_id')::uuid;
  v_correction_receipt := btrim(coalesce(p_payload->>'correction_receipt_number', ''));
  v_new_payment_id := nullif(btrim(coalesce(p_payload->>'new_payment_id', '')), '')::uuid;
  v_new_receipt := nullif(btrim(coalesce(p_payload->>'new_receipt_number', '')), '');
  v_new_method := btrim(coalesce(p_payload->>'new_method', ''));
  v_new_reference := nullif(btrim(coalesce(p_payload->>'new_reference', '')), '');
  v_reason := btrim(coalesce(p_payload->>'reason', ''));

  if v_visit_id is null
     or v_corrects_id is null
     or v_correction_id is null
     or v_correction_receipt = '' or length(v_correction_receipt) > 40
     or length(v_reason) < 1 or length(v_reason) > 240
     or (v_new_reference is not null and length(v_new_reference) > 120)
     or (p_payload->'new_amount') is null
     or jsonb_typeof(p_payload->'new_amount') <> 'number'
     or (p_payload->'new_amount')::text ~ '\.'
  then
    raise exception 'invalid_content';
  end if;

  v_new_amount := (p_payload->>'new_amount')::bigint;
  if v_new_amount < 0 or v_new_amount > 2147483647 then
    raise exception 'invalid_content';
  end if;

  select * into v_clinic
  from public.clinics c
  where c.id = p_clinic_id;

  if v_new_amount = 0 then
    if v_new_payment_id is not null or v_new_receipt is not null then
      raise exception 'invalid_content';
    end if;
    if v_new_method <> '' and not (v_new_method = any(v_clinic.payment_methods)) then
      raise exception 'invalid_payment_method';
    end if;
  else
    if v_new_payment_id is null
       or v_new_receipt is null or length(v_new_receipt) > 40
       or v_correction_id = v_new_payment_id
       or v_correction_receipt = v_new_receipt
    then
      raise exception 'invalid_content';
    end if;
    if not (v_new_method = any(v_clinic.payment_methods)) then
      raise exception 'invalid_payment_method';
    end if;
  end if;

  select * into v_orig
  from public.payments p
  where p.id = v_corrects_id
  for update;

  if not found then
    raise exception 'payment_not_found';
  end if;
  if v_orig.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_orig.visit_id <> v_visit_id or v_orig.kind not in ('payment', 'deposit') then
    raise exception 'invalid_content';
  end if;

  if exists (
    select 1 from public.payments p
    where p.id in (v_correction_id, v_new_payment_id)
      and p.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  select exists (
    select 1 from public.payments p
    where p.clinic_id = p_clinic_id
      and p.corrects_payment_id = v_orig.id
  ) into v_already_changed;

  insert into public.payments (
    id, clinic_id, visit_id, receipt_number, kind, method,
    amount, reference, corrects_payment_id, reason,
    taken_at, device_id, closing_id, created_by, created_at, seq
  )
  values (
    v_correction_id, p_clinic_id, v_visit_id, v_correction_receipt, 'correction', v_orig.method,
    (-v_orig.amount)::integer, null, v_orig.id, v_reason,
    v_orig.taken_at, p_device_id, null, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  if v_new_amount > 0 then
    insert into public.payments (
      id, clinic_id, visit_id, receipt_number, kind, method,
      amount, reference, corrects_payment_id, reason,
      taken_at, device_id, closing_id, created_by, created_at, seq
    )
    values (
      v_new_payment_id, p_clinic_id, v_visit_id, v_new_receipt,
      case when v_orig.kind = 'deposit' then 'deposit' else 'payment' end,
      v_new_method,
      v_new_amount::integer, v_new_reference, v_orig.id, v_reason,
      v_orig.taken_at, p_device_id, null, p_staff_id, coalesce(p_created_at, now()), p_seq
    );
  end if;

  if v_already_changed then
    insert into public.issues (
      clinic_id, kind, record_id, details, created_by, seq
    )
    values (
      p_clinic_id,
      'payment_changed_twice',
      v_orig.id,
      jsonb_build_object(
        'visit_id', v_visit_id,
        'payment_id', v_correction_id,
        'corrects_payment_id', v_orig.id,
        'receipt_number', v_correction_receipt,
        'new_amount', v_new_amount
      ),
      p_staff_id,
      p_seq
    );
  end if;
end;
$$;

revoke all on function public.op_payment_correct(uuid, uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 12. op_cash_close
create or replace function public.op_cash_close(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_device_id uuid,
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
  v_closed_at timestamptz;
  v_counted_cash bigint;
  v_note text;
  v_raw_ids jsonb;
  v_payment_ids uuid[];
  v_pid uuid;
  v_p public.payments%rowtype;
  v_orig public.payments%rowtype;
  v_cur public.payments%rowtype;
  v_hops integer;
  v_owner_staff uuid;
  v_owner_device uuid;
  v_is_correction_of_closed boolean;
  v_expected jsonb := '{}'::jsonb;
  v_corrections jsonb := '{}'::jsonb;
  v_expected_cash bigint := 0;
  v_difference bigint := 0;
  v_prev_amt bigint;
  v_closing_by_id jsonb := '{}'::jsonb;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'closed_at', 'counted_cash', 'note', 'payment_ids'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_closed_at := (p_payload->>'closed_at')::timestamptz;
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_raw_ids := p_payload->'payment_ids';

  if v_id is null
     or v_closed_at is null
     or (v_note is not null and length(v_note) > 500)
     or v_raw_ids is null
     or jsonb_typeof(v_raw_ids) <> 'array'
     or (p_payload->'counted_cash') is null
     or jsonb_typeof(p_payload->'counted_cash') <> 'number'
     or (p_payload->'counted_cash')::text ~ '\.'
  then
    raise exception 'invalid_content';
  end if;

  v_counted_cash := (p_payload->>'counted_cash')::bigint;
  if v_counted_cash < 0 or v_counted_cash > 2147483647 then
    raise exception 'invalid_content';
  end if;

  if jsonb_array_length(v_raw_ids) = 0 then
    raise exception 'nothing_to_close';
  end if;

  select array_agg(distinct (val)::uuid order by (val)::uuid)
  into v_payment_ids
  from jsonb_array_elements_text(v_raw_ids) as t(val);

  if v_payment_ids is null or cardinality(v_payment_ids) <> jsonb_array_length(v_raw_ids) then
    raise exception 'invalid_content';
  end if;

  if exists (
    select 1 from public.cash_closings cc where cc.id = v_id and cc.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  -- Lock every targeted payment in deterministic id order and snapshot original closing_id before updating
  for v_p in
    select * from public.payments p
    where p.id = any(v_payment_ids)
    order by p.id
    for update
  loop
    if v_p.clinic_id <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;
    if v_p.closing_id is not null then
      raise exception 'payment_already_closed';
    end if;
  end loop;

  -- Ensure every requested payment_id exists
  foreach v_pid in array v_payment_ids
  loop
    select * into v_p from public.payments p where p.id = v_pid;
    if not found then
      raise exception 'payment_not_found';
    end if;

    v_owner_staff := v_p.created_by;
    v_owner_device := v_p.device_id;
    v_is_correction_of_closed := false;

    if v_p.kind <> 'refund' and v_p.corrects_payment_id is not null then
      v_cur := v_p;
      v_hops := 0;
      while v_cur.corrects_payment_id is not null and v_hops < 10 loop
        v_hops := v_hops + 1;
        select * into v_orig
        from public.payments p2
        where p2.clinic_id = p_clinic_id
          and p2.id = v_cur.corrects_payment_id;

        if not found then
          raise exception 'payment_not_found';
        end if;
        if v_orig.closing_id is not null then
          v_owner_staff := v_p.created_by;
          v_owner_device := v_p.device_id;
          v_is_correction_of_closed := true;
          exit;
        end if;
        v_owner_staff := v_orig.created_by;
        v_owner_device := v_orig.device_id;
        v_cur := v_orig;
      end loop;
    end if;

    if v_owner_staff <> p_staff_id or v_owner_device <> p_device_id then
      raise exception 'payment_not_owned';
    end if;

    if v_is_correction_of_closed then
      v_prev_amt := coalesce((v_corrections->>v_p.method)::bigint, 0);
      v_corrections := jsonb_set(v_corrections, array[v_p.method], to_jsonb(v_prev_amt + v_p.amount), true);
    else
      v_prev_amt := coalesce((v_expected->>v_p.method)::bigint, 0);
      v_expected := jsonb_set(v_expected, array[v_p.method], to_jsonb(v_prev_amt + v_p.amount), true);
    end if;
  end loop;

  v_expected_cash := coalesce((v_expected->>'cash')::bigint, 0);
  v_difference := v_counted_cash - v_expected_cash;

  insert into public.cash_closings (
    id, clinic_id, cashier_id, device_id, closed_at,
    expected_by_method, corrections_by_method,
    counted_cash, difference, note, created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, p_staff_id, p_device_id, v_closed_at,
    v_expected, v_corrections,
    v_counted_cash::integer, v_difference::integer, v_note, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  update public.payments
  set closing_id = v_id,
      seq = p_seq
  where clinic_id = p_clinic_id
    and id = any(v_payment_ids);
end;
$$;

revoke all on function public.op_cash_close(uuid, uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 13. Updated push_ops dispatching all Stage 4 cashier ops + reason codes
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
        when 'visit.open' then
          perform public.op_visit_open(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'visit.move' then
          perform public.op_visit_move(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload);
        when 'bill.add_items' then
          perform public.op_bill_add_items(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
        when 'bill.cancel_item' then
          perform public.op_bill_cancel_item(v_ctx.clinic_id, v_ctx.staff_id, v_new_seq, v_payload, v_effective_created_at);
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

      -- Missing restore / cross-device dependency: reply 'later' without saving in ops
      if v_err_msg in (
        'patient_not_found',
        'product_or_unit_not_found',
        'unknown_device',
        'visit_not_found',
        'payment_not_found',
        'bill_item_not_found',
        'service_not_found'
      ) then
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
        'op_set_aside',
        'price_required',
        'price_already_set',
        'item_cancelled',
        'item_already_dispensed',
        'invalid_payment_method',
        'refund_exceeds_payment',
        'payment_already_closed',
        'payment_not_owned',
        'nothing_to_close'
      ) then
        v_reason := v_err_msg;
        if v_reason = 'barcode_in_use' and nullif(btrim(coalesce(v_err_hint, '')), '') is not null then
          v_detail := left(btrim(v_err_hint), 240);
        end if;
      elsif v_sqlstate = '23505' then
        if v_constraint = 'patients_clinic_id_patient_number_key' then
          v_reason := 'number_in_use';
          v_detail := 'patient_number';
        elsif v_constraint = 'visits_clinic_id_visit_number_key' then
          v_reason := 'number_in_use';
          v_detail := 'visit_number';
        elsif v_constraint = 'payments_clinic_id_receipt_number_key' then
          v_reason := 'number_in_use';
          v_detail := 'receipt_number';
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
