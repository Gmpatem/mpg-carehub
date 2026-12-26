-- New Layout #12: Price lists (second-yes confirmation), service.save/product.save guard,
-- and office role permissions (admin, accountant, treasurer).

-- 1. Create price_lists table
create table if not exists public.price_lists (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id),
  kind text not null default 'prices' check (kind in ('prices', 'cash_receiver')),
  status text not null check (status in ('waiting', 'confirmed', 'refused', 'taken_back', 'unconfirmed', 'one_person')),
  items jsonb not null default '[]'::jsonb,
  note text null,
  entered_by uuid not null references public.staff(id),
  entered_at timestamptz not null default now(),
  decided_by uuid null references public.staff(id),
  decided_at timestamptz null,
  decision_reason text null,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null
);

create index if not exists price_lists_clinic_seq_idx
  on public.price_lists (clinic_id, seq);

create index if not exists price_lists_clinic_entered_idx
  on public.price_lists (clinic_id, entered_at);

create index if not exists price_lists_clinic_status_idx
  on public.price_lists (clinic_id, status);

alter table public.price_lists enable row level security;

drop policy if exists price_lists_select_clinic on public.price_lists;
create policy price_lists_select_clinic on public.price_lists
  for select to authenticated
  using (clinic_id = public.current_active_staff_clinic_id());

revoke all on public.price_lists from public, anon, authenticated;
grant select on public.price_lists to authenticated;

-- 2. Helper: count active office PEOPLE (not roles) who have signed in at least once.
create or replace function public._count_active_office_people(p_clinic_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct s.id)::integer
  from public.staff s
  where s.clinic_id = p_clinic_id
    and s.active = true
    and s.must_change_password = false
    and (s.roles && array['admin', 'accountant', 'treasurer']::text[]);
$$;

revoke all on function public._count_active_office_people(uuid) from public, anon, authenticated;

-- 3. Helper: apply all items in a price_lists row atomically.
create or replace function public._apply_price_list_items(
  p_clinic_id uuid,
  p_seq bigint,
  p_items jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_type text;
  v_target_id uuid;
  v_new_price integer;
  v_new_val jsonb;
  v_enabled boolean;
  v_receiver text;
  v_prev_enabled boolean;
  v_prev_from timestamptz;
begin
  for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    v_type := btrim(coalesce(v_item->>'target_type', ''));
    if v_type = 'service' then
      v_target_id := (v_item->>'target_id')::uuid;
      v_new_price := case
        when v_item->'new_price' is null or jsonb_typeof(v_item->'new_price') = 'null' then null
        else (v_item->>'new_price')::integer
      end;
      if v_new_price is not null and v_new_price < 0 then
        raise exception 'invalid_content';
      end if;
      update public.services
      set price = v_new_price,
          seq = p_seq
      where id = v_target_id and clinic_id = p_clinic_id;
    elsif v_type = 'product_unit' then
      v_target_id := (v_item->>'target_id')::uuid;
      v_new_price := case
        when v_item->'new_price' is null or jsonb_typeof(v_item->'new_price') = 'null' then null
        else (v_item->>'new_price')::integer
      end;
      if v_new_price is not null and v_new_price < 0 then
        raise exception 'invalid_content';
      end if;
      update public.product_units
      set selling_price = v_new_price,
          seq = p_seq
      where id = v_target_id and clinic_id = p_clinic_id;
    elsif v_type = 'cash_receiver' then
      select cash_handover_enabled, cash_handover_from
      into v_prev_enabled, v_prev_from
      from public.clinics
      where id = p_clinic_id;

      v_new_val := case
        when jsonb_typeof(v_item->'new_value') = 'string' then (v_item->>'new_value')::jsonb
        else v_item->'new_value'
      end;
      v_enabled := coalesce((v_new_val->>'enabled')::boolean, v_prev_enabled);
      v_receiver := btrim(coalesce(v_new_val->>'receiver', 'accountant'));
      if v_receiver not in ('accountant', 'treasurer', 'both') then
        raise exception 'invalid_content';
      end if;
      update public.clinics
      set cash_handover_enabled = v_enabled,
          cash_handover_receiver = v_receiver,
          cash_handover_from = case
            when v_enabled and not v_prev_enabled then now()
            else v_prev_from
          end,
          seq = p_seq
      where id = p_clinic_id;
    else
      raise exception 'invalid_content';
    end if;
  end loop;
end;
$$;

revoke all on function public._apply_price_list_items(uuid, bigint, jsonb) from public, anon, authenticated;

-- 4. Grant price list ops + office settings ops to admin, accountant, treasurer
insert into public.role_permissions (role_code, action)
select r.code, a.action
from (values ('admin'), ('accountant'), ('treasurer')) as r(code)
cross join (values
  ('price_list.enter'),
  ('price_list.confirm'),
  ('price_list.refuse'),
  ('price_list.take_back'),
  ('price_list.let_count'),
  ('service.save'),
  ('product.save'),
  ('clinic.save'),
  ('device.manage'),
  ('bill.set_price')
) as a(action)
on conflict do nothing;

-- 5. Price list op functions
create or replace function public.op_price_list_enter(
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
  v_kind text;
  v_note text;
  v_items jsonb;
  v_item jsonb;
  v_type text;
  v_target_id uuid;
  v_new_price integer;
  v_old_price integer;
  v_name text;
  v_clean_items jsonb := '[]'::jsonb;
  v_active_office integer;
  v_now timestamptz := coalesce(p_created_at, now());
  v_status text;
  v_first_only boolean := true;
begin
  perform public._assert_json_keys(p_payload, array['id', 'kind', 'items', 'note']);

  v_id := (p_payload->>'id')::uuid;
  v_kind := btrim(coalesce(p_payload->>'kind', 'prices'));
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_items := p_payload->'items';

  if v_id is null
     or v_kind not in ('prices', 'cash_receiver')
     or v_items is null
     or jsonb_typeof(v_items) <> 'array'
     or jsonb_array_length(v_items) = 0
     or jsonb_array_length(v_items) > 200
     or (v_note is not null and length(v_note) > 300)
  then
    raise exception 'invalid_content';
  end if;

  for v_item in select value from jsonb_array_elements(v_items)
  loop
    v_type := btrim(coalesce(v_item->>'target_type', ''));
    if v_type = 'service' then
      v_target_id := (v_item->>'target_id')::uuid;
      select s.name, s.price into v_name, v_old_price
      from public.services s
      where s.id = v_target_id and s.clinic_id = p_clinic_id;
      if not found then
        raise exception 'service_not_found';
      end if;
      if v_item->'new_price' is null or jsonb_typeof(v_item->'new_price') = 'null' then
        v_new_price := null;
      elsif jsonb_typeof(v_item->'new_price') <> 'number' or (v_item->'new_price')::text ~ '\.' then
        raise exception 'invalid_content';
      else
        v_new_price := (v_item->>'new_price')::integer;
      end if;
      if v_new_price is not null and (v_new_price < 0 or v_new_price > 99999999) then
        raise exception 'invalid_content';
      end if;
      if v_old_price is not null then
        v_first_only := false;
      end if;
      v_clean_items := v_clean_items || jsonb_build_array(jsonb_build_object(
        'target_type', 'service',
        'target_id', v_target_id,
        'name', v_name,
        'old_price', v_old_price,
        'new_price', v_new_price
      ));
    elsif v_type = 'product_unit' then
      v_target_id := (v_item->>'target_id')::uuid;
      select concat_ws(' ', p.name, p.strength) || ' (' || pu.name || ')', pu.selling_price
      into v_name, v_old_price
      from public.product_units pu
      join public.products p on p.id = pu.product_id
      where pu.id = v_target_id and pu.clinic_id = p_clinic_id;
      if not found then
        raise exception 'product_or_unit_not_found';
      end if;
      if v_item->'new_price' is null or jsonb_typeof(v_item->'new_price') = 'null' then
        v_new_price := null;
      elsif jsonb_typeof(v_item->'new_price') <> 'number' or (v_item->'new_price')::text ~ '\.' then
        raise exception 'invalid_content';
      else
        v_new_price := (v_item->>'new_price')::integer;
      end if;
      if v_new_price is not null and (v_new_price < 0 or v_new_price > 99999999) then
        raise exception 'invalid_content';
      end if;
      if v_old_price is not null then
        v_first_only := false;
      end if;
      v_clean_items := v_clean_items || jsonb_build_array(jsonb_build_object(
        'target_type', 'product_unit',
        'target_id', v_target_id,
        'name', v_name,
        'old_price', v_old_price,
        'new_price', v_new_price
      ));
    elsif v_type = 'cash_receiver' then
      v_first_only := false;
      v_clean_items := v_clean_items || jsonb_build_array(jsonb_build_object(
        'target_type', 'cash_receiver',
        'target_id', null,
        'name', coalesce(v_item->>'name', 'Cash handover'),
        'old_value', v_item->'old_value',
        'new_value', v_item->'new_value'
      ));
    else
      raise exception 'invalid_content';
    end if;
  end loop;

  v_active_office := public._count_active_office_people(p_clinic_id);

  if v_first_only and v_kind = 'prices' then
    v_status := 'confirmed';
    perform public._apply_price_list_items(p_clinic_id, p_seq, v_clean_items);
  elsif v_active_office <= 1 then
    v_status := 'one_person';
    perform public._apply_price_list_items(p_clinic_id, p_seq, v_clean_items);
  else
    v_status := 'waiting';
  end if;

  insert into public.price_lists (
    id, clinic_id, kind, status, items, note,
    entered_by, entered_at, decided_by, decided_at,
    created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_kind, v_status, v_clean_items, v_note,
    p_staff_id, v_now,
    case when v_status = 'waiting' then null else p_staff_id end,
    case when v_status = 'waiting' then null else v_now end,
    p_staff_id, v_now, p_seq
  );
end;
$$;
revoke all on function public.op_price_list_enter(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

create or replace function public.op_price_list_confirm(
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
  v_row public.price_lists%rowtype;
begin
  perform public._assert_json_keys(p_payload, array['id']);
  v_id := (p_payload->>'id')::uuid;
  if v_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.price_lists where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'waiting' then
    raise exception 'already_decided';
  end if;
  if v_row.entered_by = p_staff_id then
    raise exception 'own_work_forbidden';
  end if;

  perform public._apply_price_list_items(p_clinic_id, p_seq, v_row.items);

  update public.price_lists
  set status = 'confirmed',
      decided_by = p_staff_id,
      decided_at = coalesce(p_created_at, now()),
      seq = p_seq
  where id = v_id;
end;
$$;
revoke all on function public.op_price_list_confirm(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

create or replace function public.op_price_list_refuse(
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
  v_reason text;
  v_row public.price_lists%rowtype;
begin
  perform public._assert_json_keys(p_payload, array['id', 'reason']);
  v_id := (p_payload->>'id')::uuid;
  v_reason := nullif(btrim(coalesce(p_payload->>'reason', '')), '');
  if v_id is null then
    raise exception 'invalid_content';
  end if;
  if v_reason is null or length(v_reason) > 240 then
    raise exception 'reason_required';
  end if;

  select * into v_row from public.price_lists where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'waiting' then
    raise exception 'already_decided';
  end if;
  if v_row.entered_by = p_staff_id then
    raise exception 'own_work_forbidden';
  end if;

  update public.price_lists
  set status = 'refused',
      decided_by = p_staff_id,
      decided_at = coalesce(p_created_at, now()),
      decision_reason = v_reason,
      seq = p_seq
  where id = v_id;
end;
$$;
revoke all on function public.op_price_list_refuse(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

create or replace function public.op_price_list_take_back(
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
  v_row public.price_lists%rowtype;
begin
  perform public._assert_json_keys(p_payload, array['id']);
  v_id := (p_payload->>'id')::uuid;
  if v_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.price_lists where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'waiting' then
    raise exception 'already_decided';
  end if;
  if v_row.entered_by <> p_staff_id then
    raise exception 'not_owner';
  end if;

  update public.price_lists
  set status = 'taken_back',
      decided_by = p_staff_id,
      decided_at = coalesce(p_created_at, now()),
      seq = p_seq
  where id = v_id;
end;
$$;
revoke all on function public.op_price_list_take_back(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

create or replace function public.op_price_list_let_count(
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
  v_row public.price_lists%rowtype;
  v_active_office integer;
begin
  perform public._assert_json_keys(p_payload, array['id']);
  v_id := (p_payload->>'id')::uuid;
  if v_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.price_lists where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'waiting' then
    raise exception 'already_decided';
  end if;
  if v_row.entered_by <> p_staff_id then
    raise exception 'not_owner';
  end if;

  v_active_office := public._count_active_office_people(p_clinic_id);
  -- Always check against the SERVER clock (now()), never the client clock.
  if v_active_office > 1 and (now() - v_row.entered_at) < interval '3 days' then
    raise exception 'too_early';
  end if;

  perform public._apply_price_list_items(p_clinic_id, p_seq, v_row.items);

  update public.price_lists
  set status = case when v_active_office <= 1 then 'one_person' else 'unconfirmed' end,
      decided_by = p_staff_id,
      decided_at = now(),
      seq = p_seq
  where id = v_id;
end;
$$;
revoke all on function public.op_price_list_let_count(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 6. Guard existing prices in op_service_save and op_product_save:
--    first price (existing is null or new row) counts at once;
--    changing an existing non-null price creates a waiting price_lists row instead!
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
  v_existing public.services%rowtype;
  v_found boolean := false;
  v_keep_price integer;
  v_active_office integer;
  v_pl_status text;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'name', 'category', 'price', 'active'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_name := btrim(coalesce(p_payload->>'name', ''));
  v_category := btrim(coalesce(p_payload->>'category', ''));

  if (p_payload->'price') is null or jsonb_typeof(p_payload->'price') = 'null' then
    v_price := null;
  elsif jsonb_typeof(p_payload->'price') <> 'number' or (p_payload->'price')::text ~ '\.' then
    raise exception 'invalid_content';
  else
    v_price := (p_payload->>'price')::integer;
  end if;

  v_active := coalesce((p_payload->>'active')::boolean, true);

  if v_id is null
     or v_name = ''
     or length(v_name) > 200
     or v_category not in ('consultation', 'lab', 'procedure', 'room', 'other')
     or (v_price is not null and (v_price < 0 or v_price > 99999999))
  then
    raise exception 'invalid_content';
  end if;

  select * into v_existing from public.services s where s.id = v_id;
  if found then
    if v_existing.clinic_id <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;
    v_found := true;
  end if;

  if v_found and v_existing.price is not null and v_price is distinct from v_existing.price then
    v_active_office := public._count_active_office_people(p_clinic_id);
    if v_active_office <= 1 then
      v_keep_price := v_price;
      v_pl_status := 'one_person';
    else
      v_keep_price := v_existing.price;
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
      'prices',
      v_pl_status,
      jsonb_build_array(jsonb_build_object(
        'target_type', 'service',
        'target_id', v_id,
        'name', v_name,
        'old_price', v_existing.price,
        'new_price', v_price
      )),
      'Queued from service edit',
      p_staff_id, now(),
      case when v_pl_status = 'waiting' then null else p_staff_id end,
      case when v_pl_status = 'waiting' then null else now() end,
      p_staff_id, now(), p_seq
    );
  else
    v_keep_price := v_price;
  end if;

  insert into public.services (
    id, clinic_id, name, category, price, active, created_by, seq
  )
  values (
    v_id, p_clinic_id, v_name, v_category, v_keep_price, v_active, p_staff_id, p_seq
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
  v_strength text;
  v_category text;
  v_smallest text;
  v_low_stock integer;
  v_active boolean;
  v_unit jsonb;
  v_unit_id uuid;
  v_unit_name text;
  v_unit_size integer;
  v_unit_price integer;
  v_existing_unit public.product_units%rowtype;
  v_unit_found boolean;
  v_keep_price integer;
  v_price_items jsonb := '[]'::jsonb;
  v_active_office integer;
  v_pl_status text;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'name', 'strength', 'form', 'category',
    'smallest_unit_name', 'low_stock_level', 'active', 'units'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_name := btrim(coalesce(p_payload->>'name', ''));
  v_strength := nullif(btrim(p_payload->>'strength'), '');
  v_category := btrim(coalesce(p_payload->>'category', ''));
  v_smallest := btrim(coalesce(p_payload->>'smallest_unit_name', ''));
  v_low_stock := coalesce((p_payload->>'low_stock_level')::integer, 0);
  v_active := coalesce((p_payload->>'active')::boolean, true);

  if v_id is null or v_name = '' or v_category = '' or v_smallest = '' or v_low_stock < 0 then
    raise exception 'invalid_content';
  end if;

  if jsonb_typeof(p_payload->'units') <> 'array' or jsonb_array_length(p_payload->'units') = 0 then
    raise exception 'invalid_content';
  end if;

  if exists (
    select 1 from public.products p where p.id = v_id and p.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.products (
    id, clinic_id, name, strength, form, category,
    smallest_unit_name, low_stock_level, active, created_by, seq
  )
  values (
    v_id, p_clinic_id, v_name, v_strength,
    nullif(btrim(p_payload->>'form'), ''),
    v_category, v_smallest, v_low_stock, v_active, p_staff_id, p_seq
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

  v_active_office := public._count_active_office_people(p_clinic_id);

  for v_unit in select value from jsonb_array_elements(p_payload->'units')
  loop
    perform public._assert_json_keys(v_unit, array[
      'id', 'name', 'size', 'selling_price', 'active'
    ]);

    v_unit_id := (v_unit->>'id')::uuid;
    v_unit_name := btrim(v_unit->>'name');
    if jsonb_typeof(v_unit->'size') <> 'number' or (v_unit->'size')::text ~ '\.' then
      raise exception 'invalid_content';
    end if;
    v_unit_size := (v_unit->>'size')::integer;

    if (v_unit->'selling_price') is null or jsonb_typeof(v_unit->'selling_price') = 'null' then
      v_unit_price := null;
    else
      if jsonb_typeof(v_unit->'selling_price') <> 'number' or (v_unit->'selling_price')::text ~ '\.' then
        raise exception 'invalid_content';
      end if;
      v_unit_price := (v_unit->>'selling_price')::integer;
    end if;

    select * into v_existing_unit from public.product_units pu where pu.id = v_unit_id;
    if found then
      if v_existing_unit.clinic_id <> p_clinic_id or v_existing_unit.product_id <> v_id then
        raise exception 'clinic_conflict';
      end if;
      v_unit_found := true;
    else
      v_unit_found := false;
    end if;

    if v_unit_found and v_existing_unit.selling_price is not null and v_unit_price is distinct from v_existing_unit.selling_price then
      v_price_items := v_price_items || jsonb_build_array(jsonb_build_object(
        'target_type', 'product_unit',
        'target_id', v_unit_id,
        'name', concat_ws(' ', v_name, v_strength) || ' (' || v_unit_name || ')',
        'old_price', v_existing_unit.selling_price,
        'new_price', v_unit_price
      ));
      if v_active_office <= 1 then
        v_keep_price := v_unit_price;
      else
        v_keep_price := v_existing_unit.selling_price;
      end if;
    else
      v_keep_price := v_unit_price;
    end if;

    insert into public.product_units (
      id, clinic_id, product_id, name, size, selling_price, active, created_by, seq
    )
    values (
      v_unit_id, p_clinic_id, v_id, v_unit_name, v_unit_size, v_keep_price,
      coalesce((v_unit->>'active')::boolean, true), p_staff_id, p_seq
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

  if jsonb_array_length(v_price_items) > 0 then
    v_pl_status := case when v_active_office <= 1 then 'one_person' else 'waiting' end;
    insert into public.price_lists (
      id, clinic_id, kind, status, items, note,
      entered_by, entered_at, decided_by, decided_at,
      created_by, created_at, seq
    )
    values (
      gen_random_uuid(), p_clinic_id, 'prices', v_pl_status, v_price_items,
      'Queued from product edit',
      p_staff_id, now(),
      case when v_pl_status = 'waiting' then null else p_staff_id end,
      case when v_pl_status = 'waiting' then null else now() end,
      p_staff_id, now(), p_seq
    );
  end if;
end;
$$;
revoke all on function public.op_product_save(uuid, uuid, bigint, jsonb) from public, anon, authenticated;
