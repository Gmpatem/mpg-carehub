-- Stage 5: Pharmacy and Stock schema, permissions, and transactional op handlers

-- 1. Batches: optional batch_number/expiry_date, "Not known" batch, cost kept as typed
alter table public.batches
  alter column batch_number drop not null,
  alter column expiry_date drop not null;

alter table public.batches
  drop constraint if exists batches_batch_number_check,
  add constraint batches_batch_number_check check (
    batch_number is null or length(btrim(batch_number)) between 1 and 80
  );

alter table public.batches
  drop constraint if exists batches_clinic_id_product_id_batch_number_expiry_date_key;

alter table public.batches
  add column if not exists is_not_known boolean not null default false,
  add column if not exists cost_unit_name text check (
    cost_unit_name is null or length(btrim(cost_unit_name)) between 1 and 60
  ),
  add column if not exists cost_unit_size integer check (
    cost_unit_size is null or cost_unit_size >= 1
  );

alter table public.batches
  drop constraint if exists batches_not_known_fields_chk,
  add constraint batches_not_known_fields_chk check (
    not is_not_known or (batch_number is null and expiry_date is null)
  );

create unique index if not exists batches_clinic_product_not_known_uidx
  on public.batches (clinic_id, product_id)
  where is_not_known = true;

create unique index if not exists batches_clinic_product_key_uidx
  on public.batches (
    clinic_id,
    product_id,
    coalesce(upper(btrim(batch_number)), ''),
    coalesce(expiry_date, '9999-12-31'::date)
  )
  where is_not_known = false;

create index if not exists batches_clinic_id_product_idx
  on public.batches (clinic_id, product_id);

-- 2. Stock documents & movements: add given and removed, cost fields, department, reason, note
alter table public.stock_documents
  drop constraint if exists stock_documents_kind_check,
  add constraint stock_documents_kind_check check (
    kind in ('delivery', 'transfer', 'count', 'opening', 'given', 'removed')
  );

alter table public.stock_documents
  add column if not exists department text check (
    department is null or department in ('ward', 'laboratory', 'theatre', 'emergency', 'other')
  ),
  add column if not exists reason text check (
    reason is null or reason in ('expired', 'damaged', 'lost', 'other')
  );

alter table public.stock_movements
  drop constraint if exists stock_movements_kind_check,
  add constraint stock_movements_kind_check check (
    kind in ('delivery', 'transfer', 'dispense', 'return', 'count', 'opening', 'given', 'removed')
  );

alter table public.stock_movements
  add column if not exists unit_cost integer check (unit_cost is null or unit_cost >= 0),
  add column if not exists cost_unit_name text check (
    cost_unit_name is null or length(btrim(cost_unit_name)) between 1 and 60
  ),
  add column if not exists cost_unit_size integer check (
    cost_unit_size is null or cost_unit_size >= 1
  ),
  add column if not exists department text check (
    department is null or department in ('ward', 'laboratory', 'theatre', 'emergency', 'other')
  ),
  add column if not exists reason text check (
    reason is null or reason in ('expired', 'damaged', 'lost', 'other')
  ),
  add column if not exists note text check (
    note is null or length(btrim(note)) <= 500
  );

create index if not exists stock_movements_clinic_id_product_idx
  on public.stock_movements (clinic_id, product_id, created_at desc);

create index if not exists stock_movements_clinic_id_batch_idx
  on public.stock_movements (clinic_id, batch_id);

create index if not exists stock_levels_clinic_id_product_idx
  on public.stock_levels (clinic_id, product_id);

create index if not exists stock_levels_clinic_id_batch_idx
  on public.stock_levels (clinic_id, batch_id);

create index if not exists dispenses_clinic_id_visit_idx
  on public.dispenses (clinic_id, visit_id);

-- 3. Bill items: takes_back_item_id for negative return lines
alter table public.bill_items
  add column if not exists takes_back_item_id uuid references public.bill_items(id);

alter table public.bill_items
  drop constraint if exists bill_items_quantity_check,
  drop constraint if exists bill_items_amount_check,
  add constraint bill_items_quantity_check check (
    (takes_back_item_id is null and quantity >= 1)
    or (takes_back_item_id is not null and quantity < 0)
  ),
  add constraint bill_items_amount_check check (
    amount is null
    or (takes_back_item_id is null and amount >= 0)
    or (takes_back_item_id is not null and amount <= 0)
  );

create index if not exists bill_items_clinic_id_takes_back_idx
  on public.bill_items (clinic_id, takes_back_item_id)
  where takes_back_item_id is not null;

-- 4. Permissions rows
insert into public.role_permissions (role_code, action)
values
  ('storekeeper', 'stock.give'),
  ('storekeeper', 'stock.remove'),
  ('cashier', 'bill.take_off_return')
on conflict (role_code, action) do nothing;

-- 5. Helpers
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

create or replace function public._resolve_or_create_batch(
  p_clinic_id uuid,
  p_product_id uuid,
  p_batch_id uuid,
  p_batch_number text,
  p_expiry_date date,
  p_is_not_known boolean,
  p_unit_cost integer,
  p_cost_unit_name text,
  p_cost_unit_size integer,
  p_staff_id uuid,
  p_seq bigint,
  p_created_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_norm_num text;
  v_existing public.batches%rowtype;
begin
  if p_is_not_known then
    select * into v_existing
    from public.batches b
    where b.clinic_id = p_clinic_id
      and b.product_id = p_product_id
      and b.is_not_known = true
    limit 1;

    if found then
      return v_existing.id;
    end if;

    if p_batch_id is null then
      raise exception 'invalid_content';
    end if;

    if exists (
      select 1 from public.batches b where b.id = p_batch_id and b.clinic_id <> p_clinic_id
    ) then
      raise exception 'clinic_conflict';
    end if;

    insert into public.batches (
      id, clinic_id, product_id, batch_number, expiry_date, is_not_known,
      unit_cost, cost_unit_name, cost_unit_size, created_by, created_at, seq
    )
    values (
      p_batch_id, p_clinic_id, p_product_id, null, null, true,
      null, null, null, p_staff_id, coalesce(p_created_at, now()), p_seq
    );
    return p_batch_id;
  end if;

  v_norm_num := nullif(upper(btrim(coalesce(p_batch_number, ''))), '');

  -- Check existing by natural key first (so two offline computers typing the same batch share one record)
  select * into v_existing
  from public.batches b
  where b.clinic_id = p_clinic_id
    and b.product_id = p_product_id
    and b.is_not_known = false
    and coalesce(upper(btrim(b.batch_number)), '') = coalesce(v_norm_num, '')
    and coalesce(b.expiry_date, '9999-12-31'::date) = coalesce(p_expiry_date, '9999-12-31'::date)
  limit 1;

  if found then
    if p_unit_cost is not null and p_cost_unit_name is not null and p_cost_unit_size is not null then
      update public.batches
      set unit_cost = p_unit_cost,
          cost_unit_name = p_cost_unit_name,
          cost_unit_size = p_cost_unit_size,
          seq = p_seq
      where id = v_existing.id
        and clinic_id = p_clinic_id;
    end if;
    return v_existing.id;
  end if;

  if p_batch_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_existing
  from public.batches b
  where b.id = p_batch_id;

  if found then
    if v_existing.clinic_id <> p_clinic_id or v_existing.product_id <> p_product_id then
      raise exception 'clinic_conflict';
    end if;
    if p_unit_cost is not null and p_cost_unit_name is not null and p_cost_unit_size is not null then
      update public.batches
      set unit_cost = p_unit_cost,
          cost_unit_name = p_cost_unit_name,
          cost_unit_size = p_cost_unit_size,
          seq = p_seq
      where id = v_existing.id
        and clinic_id = p_clinic_id;
    end if;
    return v_existing.id;
  end if;

  insert into public.batches (
    id, clinic_id, product_id, batch_number, expiry_date, is_not_known,
    unit_cost, cost_unit_name, cost_unit_size, created_by, created_at, seq
  )
  values (
    p_batch_id, p_clinic_id, p_product_id, v_norm_num, p_expiry_date, false,
    p_unit_cost, p_cost_unit_name, p_cost_unit_size, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  return p_batch_id;
end;
$$;

revoke all on function public._resolve_or_create_batch(uuid, uuid, uuid, text, date, boolean, integer, text, integer, uuid, bigint, timestamptz) from public, anon, authenticated;

create or replace function public._adjust_stock_level(
  p_clinic_id uuid,
  p_product_id uuid,
  p_batch_id uuid,
  p_location text,
  p_delta integer,
  p_staff_id uuid,
  p_seq bigint
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_qty integer;
begin
  insert into public.stock_levels (
    clinic_id, product_id, batch_id, location, quantity, created_by, seq
  )
  values (
    p_clinic_id, p_product_id, p_batch_id, p_location, p_delta, p_staff_id, p_seq
  )
  on conflict (clinic_id, product_id, batch_id, location) do update
  set quantity = public.stock_levels.quantity + p_delta,
      seq = p_seq
  returning quantity into v_new_qty;

  return v_new_qty;
end;
$$;

revoke all on function public._adjust_stock_level(uuid, uuid, uuid, text, integer, uuid, bigint) from public, anon, authenticated;

-- 6. Extend op_visit_open so a Pharmacist can open an emergency visit + placeholder unknown patient in one step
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

  -- A pharmacist without cashier role may only open an emergency visit
  select exists (
    select 1 from public.staff s
    where s.id = p_staff_id
      and 'cashier' = any(s.roles)
  ) into v_has_cashier;

  if not v_has_cashier and not v_is_emergency then
    raise exception 'forbidden_role';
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

-- 7. Update op_bill_cancel_item: refuse minus rows and items that already have a minus return line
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

-- 8. op_bill_take_off_return (Cashier)
create or replace function public.op_bill_take_off_return(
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
  v_visit_id uuid;
  v_orig_id uuid;
  v_qty integer;
  v_given_at timestamptz;
  v_orig public.bill_items%rowtype;
  v_already_taken_off integer;
  v_net_dispensed_smallest integer;
  v_new_amount bigint;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'visit_id', 'takes_back_item_id', 'quantity', 'given_at'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_orig_id := (p_payload->>'takes_back_item_id')::uuid;
  v_qty := (p_payload->>'quantity')::integer;
  v_given_at := nullif(btrim(coalesce(p_payload->>'given_at', '')), '')::timestamptz;

  if v_id is null or v_visit_id is null or v_orig_id is null or v_qty is null or v_qty < 1 then
    raise exception 'invalid_content';
  end if;

  select * into v_orig
  from public.bill_items bi
  where bi.id = v_orig_id
  for update;

  if not found then
    raise exception 'bill_item_not_found';
  end if;
  if v_orig.clinic_id <> p_clinic_id or v_orig.visit_id <> v_visit_id then
    raise exception 'clinic_conflict';
  end if;
  if v_orig.takes_back_item_id is not null or v_orig.cancelled_at is not null then
    raise exception 'item_cancelled';
  end if;

  select coalesce(sum(abs(bi.quantity)), 0)::integer
  into v_already_taken_off
  from public.bill_items bi
  where bi.clinic_id = p_clinic_id
    and bi.takes_back_item_id = v_orig_id
    and bi.cancelled_at is null;

  if v_qty > (v_orig.quantity - v_already_taken_off) then
    raise exception 'return_exceeds_left';
  end if;

  if v_orig.unit_price is null then
    v_new_amount := null;
  else
    v_new_amount := -((v_qty::bigint) * (v_orig.unit_price::bigint));
  end if;

  if exists (
    select 1 from public.bill_items bi where bi.id = v_id and bi.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.bill_items (
    id, clinic_id, visit_id, kind, service_id, product_id,
    name, unit_name, unit_size, quantity, unit_price, amount,
    given_at, takes_back_item_id, created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_visit_id, v_orig.kind, v_orig.service_id, v_orig.product_id,
    v_orig.name, v_orig.unit_name, v_orig.unit_size, -v_qty, v_orig.unit_price, v_new_amount::integer,
    coalesce(v_given_at, v_orig.given_at, v_orig.created_at), v_orig_id,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  -- Flag if pharmacy dispensed more offline than remains on the bill after taking off
  select coalesce(
    sum(case when d.kind = 'dispense' then d.quantity else -d.quantity end),
    0
  )::integer
  into v_net_dispensed_smallest
  from public.dispenses d
  where d.clinic_id = p_clinic_id
    and d.bill_item_id = v_orig_id;

  if v_net_dispensed_smallest > ((v_orig.quantity - v_already_taken_off - v_qty) * v_orig.unit_size) then
    insert into public.issues (
      clinic_id, kind, record_id, details, created_by, seq
    )
    values (
      p_clinic_id,
      'dispensed_twice',
      v_orig_id,
      jsonb_build_object(
        'visit_id', v_visit_id,
        'net_dispensed', v_net_dispensed_smallest,
        'remaining_on_bill', (v_orig.quantity - v_already_taken_off - v_qty) * v_orig.unit_size
      ),
      p_staff_id,
      p_seq
    );
  end if;
end;
$$;

revoke all on function public.op_bill_take_off_return(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 9. op_dispense_record (Pharmacist)
create or replace function public.op_dispense_record(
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
  v_visit_id uuid;
  v_given_at timestamptz;
  v_items jsonb;
  v_dispenses jsonb;
  v_visit public.visits%rowtype;
  v_disp jsonb;
  v_disp_id uuid;
  v_bill_item_id uuid;
  v_item public.bill_items%rowtype;
  v_batches jsonb;
  v_batch_row jsonb;
  v_mov_id uuid;
  v_batch_id uuid;
  v_resolved_batch_id uuid;
  v_is_not_known boolean;
  v_bqty integer;
  v_total_qty integer;
  v_new_level integer;
  v_net_dispensed integer;
  v_taken_off integer;
  v_max_allowed integer;
  v_batch_clinic uuid;
  v_batch_product uuid;
  v_item_elem jsonb;
begin
  perform public._assert_json_keys(p_payload, array[
    'visit_id', 'given_at', 'items', 'dispenses'
  ]);

  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_given_at := coalesce(nullif(btrim(coalesce(p_payload->>'given_at', '')), '')::timestamptz, p_created_at, now());
  v_items := coalesce(p_payload->'items', '[]'::jsonb);
  v_dispenses := coalesce(p_payload->'dispenses', '[]'::jsonb);

  if v_visit_id is null
     or jsonb_typeof(v_items) <> 'array'
     or jsonb_typeof(v_dispenses) <> 'array'
     or jsonb_array_length(v_dispenses) < 1
     or jsonb_array_length(v_dispenses) > 100
  then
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

  -- Pharmacist may add new bill items only on emergency or admitted visits, and products only
  if jsonb_array_length(v_items) > 0 then
    if not (v_visit.is_emergency or v_visit.admitted_at is not null) then
      raise exception 'forbidden_role';
    end if;
    for v_item_elem in select value from jsonb_array_elements(v_items)
    loop
      if coalesce(v_item_elem->>'kind', '') <> 'product' then
        raise exception 'forbidden_role';
      end if;
    end loop;
    perform public._insert_bill_items(p_clinic_id, p_staff_id, p_seq, v_visit, v_items, p_created_at);
  end if;

  for v_disp in select value from jsonb_array_elements(v_dispenses)
  loop
    perform public._assert_json_keys(v_disp, array[
      'id', 'bill_item_id', 'quantity', 'batches'
    ]);

    v_disp_id := (v_disp->>'id')::uuid;
    v_bill_item_id := (v_disp->>'bill_item_id')::uuid;
    v_total_qty := (v_disp->>'quantity')::integer;
    v_batches := v_disp->'batches';

    if v_disp_id is null or v_bill_item_id is null or v_total_qty is null or v_total_qty < 1
       or v_batches is null or jsonb_typeof(v_batches) <> 'array' or jsonb_array_length(v_batches) < 1
    then
      raise exception 'invalid_content';
    end if;

    select * into v_item
    from public.bill_items bi
    where bi.id = v_bill_item_id;

    if not found then
      raise exception 'bill_item_not_found';
    end if;
    if v_item.clinic_id <> p_clinic_id or v_item.visit_id <> v_visit_id or v_item.product_id is null then
      raise exception 'clinic_conflict';
    end if;

    if exists (
      select 1 from public.dispenses d where d.id = v_disp_id and d.clinic_id <> p_clinic_id
    ) then
      raise exception 'clinic_conflict';
    end if;

    -- Validate batch allocations sum to total quantity
    declare
      v_sum_bqty integer := 0;
    begin
      for v_batch_row in select value from jsonb_array_elements(v_batches)
      loop
        perform public._assert_json_keys(v_batch_row, array[
          'movement_id', 'batch_id', 'is_not_known', 'quantity'
        ]);
        v_bqty := (v_batch_row->>'quantity')::integer;
        if v_bqty is null or v_bqty < 1 then
          raise exception 'invalid_content';
        end if;
        v_sum_bqty := v_sum_bqty + v_bqty;
      end loop;
      if v_sum_bqty <> v_total_qty then
        raise exception 'invalid_content';
      end if;
    end;

    insert into public.dispenses (
      id, clinic_id, visit_id, bill_item_id, quantity, kind,
      given_at, reason, created_by, created_at, seq
    )
    values (
      v_disp_id, p_clinic_id, v_visit_id, v_bill_item_id, v_total_qty, 'dispense',
      v_given_at, null, p_staff_id, coalesce(p_created_at, now()), p_seq
    );

    for v_batch_row in select value from jsonb_array_elements(v_batches)
    loop
      v_mov_id := (v_batch_row->>'movement_id')::uuid;
      v_batch_id := (v_batch_row->>'batch_id')::uuid;
      v_is_not_known := coalesce((v_batch_row->>'is_not_known')::boolean, false);
      v_bqty := (v_batch_row->>'quantity')::integer;

      if v_mov_id is null or v_batch_id is null then
        raise exception 'invalid_content';
      end if;

      if v_is_not_known then
        v_resolved_batch_id := public._resolve_or_create_batch(
          p_clinic_id, v_item.product_id, v_batch_id, null, null, true,
          null, null, null, p_staff_id, p_seq, p_created_at
        );
      else
        select b.clinic_id, b.product_id into v_batch_clinic, v_batch_product
        from public.batches b
        where b.id = v_batch_id;
        if not found then
          raise exception 'batch_not_found';
        end if;
        if v_batch_clinic <> p_clinic_id or v_batch_product <> v_item.product_id then
          raise exception 'clinic_conflict';
        end if;
        v_resolved_batch_id := v_batch_id;
      end if;

      insert into public.stock_movements (
        id, clinic_id, product_id, batch_id, location, quantity, kind,
        document_id, dispense_id, created_by, created_at, seq
      )
      values (
        v_mov_id, p_clinic_id, v_item.product_id, v_resolved_batch_id, 'pharmacy', -v_bqty, 'dispense',
        null, v_disp_id, p_staff_id, coalesce(p_created_at, now()), p_seq
      );

      v_new_level := public._adjust_stock_level(
        p_clinic_id, v_item.product_id, v_resolved_batch_id, 'pharmacy', -v_bqty, p_staff_id, p_seq
      );

      if v_new_level < 0 then
        insert into public.issues (
          clinic_id, kind, record_id, details, created_by, seq
        )
        values (
          p_clinic_id,
          'stock_below_zero',
          v_resolved_batch_id,
          jsonb_build_object(
            'product_id', v_item.product_id,
            'batch_id', v_resolved_batch_id,
            'location', 'pharmacy',
            'quantity', v_new_level
          ),
          p_staff_id,
          p_seq
        );
      end if;
    end loop;

    -- Check over-dispense or cancelled item (never refuse drugs already given out!)
    select coalesce(
      sum(case when d.kind = 'dispense' then d.quantity else -d.quantity end),
      0
    )::integer
    into v_net_dispensed
    from public.dispenses d
    where d.clinic_id = p_clinic_id
      and d.bill_item_id = v_bill_item_id;

    select coalesce(sum(abs(bi.quantity)), 0)::integer
    into v_taken_off
    from public.bill_items bi
    where bi.clinic_id = p_clinic_id
      and bi.takes_back_item_id = v_bill_item_id
      and bi.cancelled_at is null;

    v_max_allowed := greatest(0, v_item.quantity - v_taken_off) * v_item.unit_size;
    if v_item.cancelled_at is not null or v_net_dispensed > v_max_allowed then
      insert into public.issues (
        clinic_id, kind, record_id, details, created_by, seq
      )
      values (
        p_clinic_id,
        'dispensed_twice',
        v_bill_item_id,
        jsonb_build_object(
          'visit_id', v_visit_id,
          'product_id', v_item.product_id,
          'net_dispensed', v_net_dispensed,
          'allowed', v_max_allowed,
          'cancelled', v_item.cancelled_at is not null
        ),
        p_staff_id,
        p_seq
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.op_dispense_record(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 10. op_dispense_return (Pharmacist)
create or replace function public.op_dispense_return(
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
  v_visit_id uuid;
  v_bill_item_id uuid;
  v_qty integer;
  v_reason text;
  v_reusable boolean;
  v_doc_id uuid;
  v_batches jsonb;
  v_batch_row jsonb;
  v_mov_id uuid;
  v_rem_mov_id uuid;
  v_batch_id uuid;
  v_bqty integer;
  v_sum_bqty integer := 0;
  v_item public.bill_items%rowtype;
  v_batch_clinic uuid;
  v_batch_product uuid;
  v_new_level integer;
  v_total_dispensed integer;
  v_total_returned integer;
  v_today date;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'visit_id', 'bill_item_id', 'quantity', 'reason',
    'reusable', 'removed_document_id', 'batches'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_bill_item_id := (p_payload->>'bill_item_id')::uuid;
  v_qty := (p_payload->>'quantity')::integer;
  v_reason := btrim(coalesce(p_payload->>'reason', ''));
  v_reusable := coalesce((p_payload->>'reusable')::boolean, true);
  v_doc_id := nullif(btrim(coalesce(p_payload->>'removed_document_id', '')), '')::uuid;
  v_batches := p_payload->'batches';

  if v_id is null or v_visit_id is null or v_bill_item_id is null
     or v_qty is null or v_qty < 1
     or length(v_reason) < 1 or length(v_reason) > 240
     or v_batches is null or jsonb_typeof(v_batches) <> 'array' or jsonb_array_length(v_batches) < 1
  then
    raise exception 'invalid_content';
  end if;

  if not v_reusable and v_doc_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_item
  from public.bill_items bi
  where bi.id = v_bill_item_id;

  if not found then
    raise exception 'bill_item_not_found';
  end if;
  if v_item.clinic_id <> p_clinic_id or v_item.visit_id <> v_visit_id or v_item.product_id is null then
    raise exception 'clinic_conflict';
  end if;

  for v_batch_row in select value from jsonb_array_elements(v_batches)
  loop
    perform public._assert_json_keys(v_batch_row, array[
      'movement_id', 'removed_movement_id', 'batch_id', 'quantity'
    ]);
    v_bqty := (v_batch_row->>'quantity')::integer;
    if v_bqty is null or v_bqty < 1 then
      raise exception 'invalid_content';
    end if;
    v_sum_bqty := v_sum_bqty + v_bqty;
  end loop;

  if v_sum_bqty <> v_qty then
    raise exception 'invalid_content';
  end if;

  insert into public.dispenses (
    id, clinic_id, visit_id, bill_item_id, quantity, kind,
    given_at, reason, created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_visit_id, v_bill_item_id, v_qty, 'return',
    coalesce(p_created_at, now()), v_reason, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  if not v_reusable then
    v_today := coalesce(p_created_at, now())::date;
    insert into public.stock_documents (
      id, clinic_id, kind, doc_date, location, reason, note, created_by, created_at, seq
    )
    values (
      v_doc_id, p_clinic_id, 'removed', v_today, 'pharmacy', 'damaged', v_reason,
      p_staff_id, coalesce(p_created_at, now()), p_seq
    );
  end if;

  for v_batch_row in select value from jsonb_array_elements(v_batches)
  loop
    v_mov_id := (v_batch_row->>'movement_id')::uuid;
    v_rem_mov_id := nullif(btrim(coalesce(v_batch_row->>'removed_movement_id', '')), '')::uuid;
    v_batch_id := (v_batch_row->>'batch_id')::uuid;
    v_bqty := (v_batch_row->>'quantity')::integer;

    if v_mov_id is null or v_batch_id is null or (not v_reusable and v_rem_mov_id is null) then
      raise exception 'invalid_content';
    end if;

    select b.clinic_id, b.product_id into v_batch_clinic, v_batch_product
    from public.batches b
    where b.id = v_batch_id;
    if not found then
      raise exception 'batch_not_found';
    end if;
    if v_batch_clinic <> p_clinic_id or v_batch_product <> v_item.product_id then
      raise exception 'clinic_conflict';
    end if;

    insert into public.stock_movements (
      id, clinic_id, product_id, batch_id, location, quantity, kind,
      document_id, dispense_id, note, created_by, created_at, seq
    )
    values (
      v_mov_id, p_clinic_id, v_item.product_id, v_batch_id, 'pharmacy', v_bqty, 'return',
      null, v_id, v_reason, p_staff_id, coalesce(p_created_at, now()), p_seq
    );

    v_new_level := public._adjust_stock_level(
      p_clinic_id, v_item.product_id, v_batch_id, 'pharmacy', v_bqty, p_staff_id, p_seq
    );

    if not v_reusable then
      insert into public.stock_movements (
        id, clinic_id, product_id, batch_id, location, quantity, kind,
        document_id, dispense_id, reason, note, created_by, created_at, seq
      )
      values (
        v_rem_mov_id, p_clinic_id, v_item.product_id, v_batch_id, 'pharmacy', -v_bqty, 'removed',
        v_doc_id, v_id, 'damaged', v_reason, p_staff_id, coalesce(p_created_at, now()), p_seq
      );

      v_new_level := public._adjust_stock_level(
        p_clinic_id, v_item.product_id, v_batch_id, 'pharmacy', -v_bqty, p_staff_id, p_seq
      );
    end if;
  end loop;

  -- Flag if concurrent offline returns together exceed what was dispensed
  select
    coalesce(sum(case when d.kind = 'dispense' then d.quantity else 0 end), 0)::integer,
    coalesce(sum(case when d.kind = 'return' then d.quantity else 0 end), 0)::integer
  into v_total_dispensed, v_total_returned
  from public.dispenses d
  where d.clinic_id = p_clinic_id
    and d.bill_item_id = v_bill_item_id;

  if v_total_returned > v_total_dispensed then
    insert into public.issues (
      clinic_id, kind, record_id, details, created_by, seq
    )
    values (
      p_clinic_id,
      'dispensed_twice',
      v_bill_item_id,
      jsonb_build_object(
        'visit_id', v_visit_id,
        'product_id', v_item.product_id,
        'total_dispensed', v_total_dispensed,
        'total_returned', v_total_returned
      ),
      p_staff_id,
      p_seq
    );
  end if;
end;
$$;

revoke all on function public.op_dispense_return(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 11. op_stock_receive (Storekeeper)
create or replace function public.op_stock_receive(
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
  v_doc_id uuid;
  v_doc_date date;
  v_supplier text;
  v_invoice text;
  v_note text;
  v_lines jsonb;
  v_line jsonb;
  v_mov_id uuid;
  v_product_id uuid;
  v_batch_id uuid;
  v_resolved_batch_id uuid;
  v_batch_number text;
  v_expiry_date date;
  v_qty integer;
  v_unit_cost integer;
  v_cost_unit_name text;
  v_cost_unit_size integer;
  v_prod_clinic uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'document_id', 'doc_date', 'supplier', 'supplier_invoice', 'note', 'lines'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_doc_date := (p_payload->>'doc_date')::date;
  v_supplier := nullif(btrim(coalesce(p_payload->>'supplier', '')), '');
  v_invoice := nullif(btrim(coalesce(p_payload->>'supplier_invoice', '')), '');
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_lines := p_payload->'lines';

  if v_doc_id is null or v_doc_date is null
     or (v_supplier is not null and length(v_supplier) > 160)
     or (v_invoice is not null and length(v_invoice) > 80)
     or (v_note is not null and length(v_note) > 500)
     or v_lines is null or jsonb_typeof(v_lines) <> 'array'
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 100
  then
    raise exception 'invalid_content';
  end if;

  if exists (
    select 1 from public.stock_documents d where d.id = v_doc_id and d.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.stock_documents (
    id, clinic_id, kind, doc_date, supplier, supplier_invoice,
    location, note, created_by, created_at, seq
  )
  values (
    v_doc_id, p_clinic_id, 'delivery', v_doc_date, v_supplier, v_invoice,
    'store', v_note, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    perform public._assert_json_keys(v_line, array[
      'movement_id', 'product_id', 'batch_id', 'batch_number', 'expiry_date',
      'quantity', 'unit_cost', 'cost_unit_name', 'cost_unit_size'
    ]);

    v_mov_id := (v_line->>'movement_id')::uuid;
    v_product_id := (v_line->>'product_id')::uuid;
    v_batch_id := (v_line->>'batch_id')::uuid;
    v_batch_number := nullif(btrim(coalesce(v_line->>'batch_number', '')), '');
    v_expiry_date := nullif(btrim(coalesce(v_line->>'expiry_date', '')), '')::date;
    v_qty := (v_line->>'quantity')::integer;
    v_unit_cost := nullif(btrim(coalesce(v_line->>'unit_cost', '')), '')::integer;
    v_cost_unit_name := nullif(btrim(coalesce(v_line->>'cost_unit_name', '')), '');
    v_cost_unit_size := nullif(btrim(coalesce(v_line->>'cost_unit_size', '')), '')::integer;

    if v_mov_id is null or v_product_id is null or v_batch_id is null
       or v_qty is null or v_qty < 1
       or v_batch_number is null or v_expiry_date is null
       or (v_unit_cost is not null and (v_unit_cost < 0 or v_cost_unit_name is null or v_cost_unit_size is null or v_cost_unit_size < 1))
    then
      raise exception 'invalid_content';
    end if;

    select p.clinic_id into v_prod_clinic from public.products p where p.id = v_product_id;
    if not found then
      raise exception 'product_or_unit_not_found';
    end if;
    if v_prod_clinic <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;

    v_resolved_batch_id := public._resolve_or_create_batch(
      p_clinic_id, v_product_id, v_batch_id, v_batch_number, v_expiry_date, false,
      v_unit_cost, v_cost_unit_name, v_cost_unit_size, p_staff_id, p_seq, p_created_at
    );

    insert into public.stock_movements (
      id, clinic_id, product_id, batch_id, location, quantity, kind,
      document_id, unit_cost, cost_unit_name, cost_unit_size,
      created_by, created_at, seq
    )
    values (
      v_mov_id, p_clinic_id, v_product_id, v_resolved_batch_id, 'store', v_qty, 'delivery',
      v_doc_id, v_unit_cost, v_cost_unit_name, v_cost_unit_size,
      p_staff_id, coalesce(p_created_at, now()), p_seq
    );

    perform public._adjust_stock_level(
      p_clinic_id, v_product_id, v_resolved_batch_id, 'store', v_qty, p_staff_id, p_seq
    );
  end loop;
end;
$$;

revoke all on function public.op_stock_receive(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 12. op_stock_transfer (Storekeeper): store -> pharmacy OR pharmacy -> store
create or replace function public.op_stock_transfer(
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
  v_doc_id uuid;
  v_doc_date date;
  v_direction text;
  v_note text;
  v_from_loc text;
  v_to_loc text;
  v_lines jsonb;
  v_line jsonb;
  v_out_mov_id uuid;
  v_in_mov_id uuid;
  v_product_id uuid;
  v_batch_id uuid;
  v_resolved_batch_id uuid;
  v_is_not_known boolean;
  v_qty integer;
  v_new_level integer;
  v_prod_clinic uuid;
  v_batch_clinic uuid;
  v_batch_product uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'document_id', 'doc_date', 'direction', 'note', 'lines'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_doc_date := (p_payload->>'doc_date')::date;
  v_direction := btrim(coalesce(p_payload->>'direction', ''));
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_lines := p_payload->'lines';

  if v_doc_id is null or v_doc_date is null
     or v_direction not in ('to_pharmacy', 'to_store')
     or (v_note is not null and length(v_note) > 500)
     or v_lines is null or jsonb_typeof(v_lines) <> 'array'
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 100
  then
    raise exception 'invalid_content';
  end if;

  if v_direction = 'to_pharmacy' then
    v_from_loc := 'store';
    v_to_loc := 'pharmacy';
  else
    v_from_loc := 'pharmacy';
    v_to_loc := 'store';
  end if;

  insert into public.stock_documents (
    id, clinic_id, kind, doc_date, location, note, created_by, created_at, seq
  )
  values (
    v_doc_id, p_clinic_id, 'transfer', v_doc_date, v_to_loc, v_note,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    perform public._assert_json_keys(v_line, array[
      'out_movement_id', 'in_movement_id', 'product_id', 'batch_id', 'is_not_known', 'quantity'
    ]);

    v_out_mov_id := (v_line->>'out_movement_id')::uuid;
    v_in_mov_id := (v_line->>'in_movement_id')::uuid;
    v_product_id := (v_line->>'product_id')::uuid;
    v_batch_id := (v_line->>'batch_id')::uuid;
    v_is_not_known := coalesce((v_line->>'is_not_known')::boolean, false);
    v_qty := (v_line->>'quantity')::integer;

    if v_out_mov_id is null or v_in_mov_id is null or v_product_id is null or v_batch_id is null
       or v_qty is null or v_qty < 1
    then
      raise exception 'invalid_content';
    end if;

    select p.clinic_id into v_prod_clinic from public.products p where p.id = v_product_id;
    if not found then
      raise exception 'product_or_unit_not_found';
    end if;
    if v_prod_clinic <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;

    if v_is_not_known then
      v_resolved_batch_id := public._resolve_or_create_batch(
        p_clinic_id, v_product_id, v_batch_id, null, null, true,
        null, null, null, p_staff_id, p_seq, p_created_at
      );
    else
      select b.clinic_id, b.product_id into v_batch_clinic, v_batch_product
      from public.batches b where b.id = v_batch_id;
      if not found then
        raise exception 'batch_not_found';
      end if;
      if v_batch_clinic <> p_clinic_id or v_batch_product <> v_product_id then
        raise exception 'clinic_conflict';
      end if;
      v_resolved_batch_id := v_batch_id;
    end if;

    insert into public.stock_movements (
      id, clinic_id, product_id, batch_id, location, quantity, kind,
      document_id, note, created_by, created_at, seq
    )
    values
      (v_out_mov_id, p_clinic_id, v_product_id, v_resolved_batch_id, v_from_loc, -v_qty, 'transfer',
       v_doc_id, v_note, p_staff_id, coalesce(p_created_at, now()), p_seq),
      (v_in_mov_id, p_clinic_id, v_product_id, v_resolved_batch_id, v_to_loc, v_qty, 'transfer',
       v_doc_id, v_note, p_staff_id, coalesce(p_created_at, now()), p_seq);

    v_new_level := public._adjust_stock_level(
      p_clinic_id, v_product_id, v_resolved_batch_id, v_from_loc, -v_qty, p_staff_id, p_seq
    );
    perform public._adjust_stock_level(
      p_clinic_id, v_product_id, v_resolved_batch_id, v_to_loc, v_qty, p_staff_id, p_seq
    );

    if v_new_level < 0 then
      insert into public.issues (
        clinic_id, kind, record_id, details, created_by, seq
      )
      values (
        p_clinic_id,
        'stock_below_zero',
        v_resolved_batch_id,
        jsonb_build_object(
          'product_id', v_product_id,
          'batch_id', v_resolved_batch_id,
          'location', v_from_loc,
          'quantity', v_new_level
        ),
        p_staff_id,
        p_seq
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.op_stock_transfer(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 13. op_stock_give (Storekeeper): give supplies from main store to a department
create or replace function public.op_stock_give(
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
  v_doc_id uuid;
  v_doc_date date;
  v_department text;
  v_note text;
  v_lines jsonb;
  v_line jsonb;
  v_mov_id uuid;
  v_product_id uuid;
  v_batch_id uuid;
  v_resolved_batch_id uuid;
  v_is_not_known boolean;
  v_qty integer;
  v_new_level integer;
  v_prod_clinic uuid;
  v_batch_clinic uuid;
  v_batch_product uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'document_id', 'doc_date', 'department', 'note', 'lines'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_doc_date := (p_payload->>'doc_date')::date;
  v_department := btrim(coalesce(p_payload->>'department', ''));
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_lines := p_payload->'lines';

  if v_doc_id is null or v_doc_date is null
     or v_department not in ('ward', 'laboratory', 'theatre', 'emergency', 'other')
     or (v_note is not null and length(v_note) > 500)
     or v_lines is null or jsonb_typeof(v_lines) <> 'array'
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 100
  then
    raise exception 'invalid_content';
  end if;

  insert into public.stock_documents (
    id, clinic_id, kind, doc_date, location, department, note, created_by, created_at, seq
  )
  values (
    v_doc_id, p_clinic_id, 'given', v_doc_date, 'store', v_department, v_note,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    perform public._assert_json_keys(v_line, array[
      'movement_id', 'product_id', 'batch_id', 'is_not_known', 'quantity'
    ]);

    v_mov_id := (v_line->>'movement_id')::uuid;
    v_product_id := (v_line->>'product_id')::uuid;
    v_batch_id := (v_line->>'batch_id')::uuid;
    v_is_not_known := coalesce((v_line->>'is_not_known')::boolean, false);
    v_qty := (v_line->>'quantity')::integer;

    if v_mov_id is null or v_product_id is null or v_batch_id is null
       or v_qty is null or v_qty < 1
    then
      raise exception 'invalid_content';
    end if;

    select p.clinic_id into v_prod_clinic from public.products p where p.id = v_product_id;
    if not found then
      raise exception 'product_or_unit_not_found';
    end if;
    if v_prod_clinic <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;

    if v_is_not_known then
      v_resolved_batch_id := public._resolve_or_create_batch(
        p_clinic_id, v_product_id, v_batch_id, null, null, true,
        null, null, null, p_staff_id, p_seq, p_created_at
      );
    else
      select b.clinic_id, b.product_id into v_batch_clinic, v_batch_product
      from public.batches b where b.id = v_batch_id;
      if not found then
        raise exception 'batch_not_found';
      end if;
      if v_batch_clinic <> p_clinic_id or v_batch_product <> v_product_id then
        raise exception 'clinic_conflict';
      end if;
      v_resolved_batch_id := v_batch_id;
    end if;

    insert into public.stock_movements (
      id, clinic_id, product_id, batch_id, location, quantity, kind,
      document_id, department, note, created_by, created_at, seq
    )
    values (
      v_mov_id, p_clinic_id, v_product_id, v_resolved_batch_id, 'store', -v_qty, 'given',
      v_doc_id, v_department, v_note, p_staff_id, coalesce(p_created_at, now()), p_seq
    );

    v_new_level := public._adjust_stock_level(
      p_clinic_id, v_product_id, v_resolved_batch_id, 'store', -v_qty, p_staff_id, p_seq
    );

    if v_new_level < 0 then
      insert into public.issues (
        clinic_id, kind, record_id, details, created_by, seq
      )
      values (
        p_clinic_id,
        'stock_below_zero',
        v_resolved_batch_id,
        jsonb_build_object(
          'product_id', v_product_id,
          'batch_id', v_resolved_batch_id,
          'location', 'store',
          'quantity', v_new_level
        ),
        p_staff_id,
        p_seq
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.op_stock_give(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 14. op_stock_remove (Storekeeper): remove expired, damaged, lost, or other stock
create or replace function public.op_stock_remove(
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
  v_doc_id uuid;
  v_mov_id uuid;
  v_doc_date date;
  v_product_id uuid;
  v_batch_id uuid;
  v_location text;
  v_qty integer;
  v_reason text;
  v_note text;
  v_batch_clinic uuid;
  v_batch_product uuid;
  v_new_level integer;
begin
  perform public._assert_json_keys(p_payload, array[
    'document_id', 'movement_id', 'doc_date', 'product_id', 'batch_id',
    'location', 'quantity', 'reason', 'note'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_mov_id := (p_payload->>'movement_id')::uuid;
  v_doc_date := (p_payload->>'doc_date')::date;
  v_product_id := (p_payload->>'product_id')::uuid;
  v_batch_id := (p_payload->>'batch_id')::uuid;
  v_location := btrim(coalesce(p_payload->>'location', ''));
  v_qty := (p_payload->>'quantity')::integer;
  v_reason := btrim(coalesce(p_payload->>'reason', ''));
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');

  if v_doc_id is null or v_mov_id is null or v_doc_date is null
     or v_product_id is null or v_batch_id is null
     or v_location not in ('store', 'pharmacy')
     or v_qty is null or v_qty < 1
     or v_reason not in ('expired', 'damaged', 'lost', 'other')
     or (v_note is not null and length(v_note) > 500)
     or (v_reason = 'other' and v_note is null)
  then
    raise exception 'invalid_content';
  end if;

  select b.clinic_id, b.product_id into v_batch_clinic, v_batch_product
  from public.batches b where b.id = v_batch_id;
  if not found then
    raise exception 'batch_not_found';
  end if;
  if v_batch_clinic <> p_clinic_id or v_batch_product <> v_product_id then
    raise exception 'clinic_conflict';
  end if;

  insert into public.stock_documents (
    id, clinic_id, kind, doc_date, location, reason, note, created_by, created_at, seq
  )
  values (
    v_doc_id, p_clinic_id, 'removed', v_doc_date, v_location, v_reason, v_note,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  insert into public.stock_movements (
    id, clinic_id, product_id, batch_id, location, quantity, kind,
    document_id, reason, note, created_by, created_at, seq
  )
  values (
    v_mov_id, p_clinic_id, v_product_id, v_batch_id, v_location, -v_qty, 'removed',
    v_doc_id, v_reason, v_note, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  v_new_level := public._adjust_stock_level(
    p_clinic_id, v_product_id, v_batch_id, v_location, -v_qty, p_staff_id, p_seq
  );

  if v_new_level < 0 then
    insert into public.issues (
      clinic_id, kind, record_id, details, created_by, seq
    )
    values (
      p_clinic_id,
      'stock_below_zero',
      v_batch_id,
      jsonb_build_object(
        'product_id', v_product_id,
        'batch_id', v_batch_id,
        'location', v_location,
        'quantity', v_new_level
      ),
      p_staff_id,
      p_seq
    );
  end if;
end;
$$;

revoke all on function public.op_stock_remove(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 15. op_stock_count (Storekeeper): server adds (counted - expected) so concurrent ops are never lost
create or replace function public.op_stock_count(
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
  v_doc_id uuid;
  v_doc_date date;
  v_location text;
  v_note text;
  v_lines jsonb;
  v_line jsonb;
  v_mov_id uuid;
  v_product_id uuid;
  v_batch_id uuid;
  v_resolved_batch_id uuid;
  v_batch_number text;
  v_expiry_date date;
  v_is_not_known boolean;
  v_expected integer;
  v_counted integer;
  v_diff integer;
  v_prod_clinic uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'document_id', 'doc_date', 'location', 'note', 'lines'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_doc_date := (p_payload->>'doc_date')::date;
  v_location := btrim(coalesce(p_payload->>'location', ''));
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_lines := p_payload->'lines';

  if v_doc_id is null or v_doc_date is null
     or v_location not in ('store', 'pharmacy')
     or (v_note is not null and length(v_note) > 500)
     or v_lines is null or jsonb_typeof(v_lines) <> 'array'
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 100
  then
    raise exception 'invalid_content';
  end if;

  insert into public.stock_documents (
    id, clinic_id, kind, doc_date, location, note, created_by, created_at, seq
  )
  values (
    v_doc_id, p_clinic_id, 'count', v_doc_date, v_location, v_note,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    perform public._assert_json_keys(v_line, array[
      'movement_id', 'product_id', 'batch_id', 'batch_number', 'expiry_date',
      'is_not_known', 'expected_quantity', 'counted_quantity'
    ]);

    v_mov_id := (v_line->>'movement_id')::uuid;
    v_product_id := (v_line->>'product_id')::uuid;
    v_batch_id := (v_line->>'batch_id')::uuid;
    v_batch_number := nullif(btrim(coalesce(v_line->>'batch_number', '')), '');
    v_expiry_date := nullif(btrim(coalesce(v_line->>'expiry_date', '')), '')::date;
    v_is_not_known := coalesce((v_line->>'is_not_known')::boolean, false);
    v_expected := (v_line->>'expected_quantity')::integer;
    v_counted := (v_line->>'counted_quantity')::integer;

    if v_mov_id is null or v_product_id is null or v_batch_id is null
       or v_expected is null or v_counted is null or v_counted < 0
    then
      raise exception 'invalid_content';
    end if;

    select p.clinic_id into v_prod_clinic from public.products p where p.id = v_product_id;
    if not found then
      raise exception 'product_or_unit_not_found';
    end if;
    if v_prod_clinic <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;

    v_resolved_batch_id := public._resolve_or_create_batch(
      p_clinic_id, v_product_id, v_batch_id, v_batch_number, v_expiry_date, v_is_not_known,
      null, null, null, p_staff_id, p_seq, p_created_at
    );

    v_diff := v_counted - v_expected;
    if v_diff <> 0 then
      insert into public.stock_movements (
        id, clinic_id, product_id, batch_id, location, quantity, kind,
        document_id, note, created_by, created_at, seq
      )
      values (
        v_mov_id, p_clinic_id, v_product_id, v_resolved_batch_id, v_location, v_diff, 'count',
        v_doc_id, v_note, p_staff_id, coalesce(p_created_at, now()), p_seq
      );

      perform public._adjust_stock_level(
        p_clinic_id, v_product_id, v_resolved_batch_id, v_location, v_diff, p_staff_id, p_seq
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.op_stock_count(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 16. op_stock_opening (Admin or Storekeeper): one finished row of Prices and stock
create or replace function public.op_stock_opening(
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
  v_doc_id uuid;
  v_doc_date date;
  v_product_id uuid;
  v_batch_id uuid;
  v_resolved_batch_id uuid;
  v_batch_number text;
  v_expiry_date date;
  v_quantities jsonb;
  v_qrow jsonb;
  v_mov_id uuid;
  v_location text;
  v_qty integer;
  v_prod_clinic uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'document_id', 'doc_date', 'product_id', 'batch_id', 'batch_number',
    'expiry_date', 'quantities'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_doc_date := (p_payload->>'doc_date')::date;
  v_product_id := (p_payload->>'product_id')::uuid;
  v_batch_id := (p_payload->>'batch_id')::uuid;
  v_batch_number := nullif(btrim(coalesce(p_payload->>'batch_number', '')), '');
  v_expiry_date := nullif(btrim(coalesce(p_payload->>'expiry_date', '')), '')::date;
  v_quantities := p_payload->'quantities';

  if v_doc_id is null or v_doc_date is null or v_product_id is null or v_batch_id is null
     or v_expiry_date is null
     or v_quantities is null or jsonb_typeof(v_quantities) <> 'array'
     or jsonb_array_length(v_quantities) < 1 or jsonb_array_length(v_quantities) > 2
  then
    raise exception 'invalid_content';
  end if;

  select p.clinic_id into v_prod_clinic from public.products p where p.id = v_product_id;
  if not found then
    raise exception 'product_or_unit_not_found';
  end if;
  if v_prod_clinic <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;

  v_resolved_batch_id := public._resolve_or_create_batch(
    p_clinic_id, v_product_id, v_batch_id, v_batch_number, v_expiry_date, false,
    null, null, null, p_staff_id, p_seq, p_created_at
  );

  insert into public.stock_documents (
    id, clinic_id, kind, doc_date, location, note, created_by, created_at, seq
  )
  values (
    v_doc_id, p_clinic_id, 'opening', v_doc_date, null, null,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  for v_qrow in select value from jsonb_array_elements(v_quantities)
  loop
    perform public._assert_json_keys(v_qrow, array[
      'movement_id', 'location', 'quantity'
    ]);

    v_mov_id := (v_qrow->>'movement_id')::uuid;
    v_location := btrim(coalesce(v_qrow->>'location', ''));
    v_qty := (v_qrow->>'quantity')::integer;

    if v_mov_id is null or v_location not in ('store', 'pharmacy') or v_qty is null or v_qty < 0 then
      raise exception 'invalid_content';
    end if;

    if exists (
      select 1 from public.stock_movements sm
      where sm.clinic_id = p_clinic_id
        and sm.batch_id = v_resolved_batch_id
        and sm.location = v_location
        and sm.kind = 'opening'
    ) then
      raise exception 'opening_already_exists';
    end if;

    if v_qty > 0 then
      insert into public.stock_movements (
        id, clinic_id, product_id, batch_id, location, quantity, kind,
        document_id, created_by, created_at, seq
      )
      values (
        v_mov_id, p_clinic_id, v_product_id, v_resolved_batch_id, v_location, v_qty, 'opening',
        v_doc_id, p_staff_id, coalesce(p_created_at, now()), p_seq
      );

      perform public._adjust_stock_level(
        p_clinic_id, v_product_id, v_resolved_batch_id, v_location, v_qty, p_staff_id, p_seq
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.op_stock_opening(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 17. Update push_ops with Stage 5 ops, pharmacy module checks, and new reason codes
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
  v_results jsonb := '[]'::jsonb;
  v_op jsonb;
  v_op_index integer := 0;
  v_op_id uuid;
  v_type text;
  v_device_id uuid;
  v_created_at timestamptz;
  v_payload jsonb;
  v_existing_clinic_id uuid;
  v_existing_result jsonb;
  v_device_clinic_id uuid;
  v_new_seq bigint;
  v_res jsonb;
  v_sqlstate text;
  v_constraint text;
  v_err_msg text;
  v_err_hint text;
  v_reason text;
  v_detail text;
  v_batch_now timestamptz := now();
  v_clock_wrong boolean := false;
  v_effective_created_at timestamptz;
begin
  if p_sent_at is null then
    raise exception 'invalid_envelope' using errcode = '22023';
  end if;

  if p_ops is null or jsonb_typeof(p_ops) <> 'array' then
    raise exception 'invalid_envelope' using errcode = '22023';
  end if;

  if jsonb_array_length(p_ops) > 50 then
    raise exception 'batch_too_large' using errcode = '22023';
  end if;

  select * into v_ctx from public._verify_caller_hospital(p_hospital_code);

  for v_op in select value from jsonb_array_elements(p_ops)
  loop
    v_op_index := v_op_index + 1;
    begin
      if jsonb_typeof(v_op) <> 'object' then
        raise exception 'invalid_envelope';
      end if;

      v_op_id := (v_op->>'op_id')::uuid;
      v_type := btrim(coalesce(v_op->>'type', ''));
      v_device_id := (v_op->>'device_id')::uuid;
      v_created_at := coalesce((v_op->>'created_at')::timestamptz, v_batch_now);
      v_payload := v_op->'payload';

      if v_op_id is null or v_type = '' or v_device_id is null or jsonb_typeof(v_payload) <> 'object' then
        raise exception 'invalid_envelope';
      end if;
    exception when others then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'op_id', v_op->>'op_id',
        'status', 'rejected',
        'reason', 'invalid_envelope',
        'detail', 'invalid_envelope'
      ));
      continue;
    end;

    -- Idempotency check across hospitals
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

    -- If this op was already set aside by an Admin, never apply it even if it arrives later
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

    -- Each op runs in its own subtransaction, locking clinics row to advance seq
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

      if not public._staff_has_action(v_ctx.staff_id, v_type) then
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
        'item_has_return_line',
        'return_exceeds_left',
        'invalid_payment_method',
        'refund_exceeds_payment',
        'payment_already_closed',
        'payment_not_owned',
        'nothing_to_close',
        'opening_already_exists'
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
