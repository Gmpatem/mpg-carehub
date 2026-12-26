-- Cashier look, part A, numbers 1, 2, 3 and 5:
-- #1: nobody can change a price alone by re-entering a service or unit under the same name,
--     by renaming one, or by changing the size of a unit that has a price.
-- #2: Undo by the Director restores exactly the state before the change.
-- #3: a staff request knows the roles before the change, so the app can say what was done.
-- #5: a person who is already active is never activated again.

-- ---------------------------------------------------------------------------
-- #1: which names already had a price in this hospital
-- ---------------------------------------------------------------------------

-- Capitals and extra spaces make no difference between two names.
create or replace function public._price_name(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')));
$$;
revoke all on function public._price_name(text) from public, anon, authenticated;

-- One row for each name that ever had a price, with its newest price and size.
-- scope is 'service', 'product:<id>' or 'drug:<name and strength>'.
create table if not exists public.price_names (
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  scope text not null,
  name text not null,
  price integer not null,
  size integer not null default 1,
  primary key (clinic_id, scope, name)
);

alter table public.price_names enable row level security;
drop policy if exists price_names_select_clinic on public.price_names;
create policy price_names_select_clinic on public.price_names
  for select to authenticated
  using (clinic_id = public.current_active_staff_clinic_id());
revoke all on public.price_names from public, anon, authenticated;
grant select on public.price_names to authenticated;

create or replace function public._remember_price_name(
  p_clinic_id uuid, p_scope text, p_name text, p_price integer, p_size integer
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.price_names (clinic_id, scope, name, price, size)
  values (p_clinic_id, p_scope, public._price_name(p_name), p_price, p_size)
  on conflict (clinic_id, scope, name) do update
  set price = excluded.price, size = excluded.size;
$$;
revoke all on function public._remember_price_name(uuid, text, text, integer, integer) from public, anon, authenticated;

create or replace function public._drug_scope(p_name text, p_strength text)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'drug:' || public._price_name(concat_ws(' ', p_name, p_strength));
$$;
revoke all on function public._drug_scope(text, text) from public, anon, authenticated;

create or replace function public._remember_service_price()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.price is not null and (
    tg_op = 'INSERT'
    or new.price is distinct from old.price
    or public._price_name(new.name) <> public._price_name(old.name)
  ) then
    perform public._remember_price_name(new.clinic_id, 'service', new.name, new.price, 1);
  end if;
  return null;
end;
$$;
revoke all on function public._remember_service_price() from public, anon, authenticated;

create or replace function public._remember_unit_price()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text;
begin
  if new.selling_price is not null and (
    tg_op = 'INSERT'
    or new.selling_price is distinct from old.selling_price
    or new.size is distinct from old.size
    or public._price_name(new.name) <> public._price_name(old.name)
  ) then
    select public._drug_scope(p.name, p.strength) into v_scope
    from public.products p where p.id = new.product_id;
    perform public._remember_price_name(new.clinic_id, 'product:' || new.product_id, new.name, new.selling_price, new.size);
    perform public._remember_price_name(new.clinic_id, v_scope, new.name, new.selling_price, new.size);
  end if;
  return null;
end;
$$;
revoke all on function public._remember_unit_price() from public, anon, authenticated;

-- A drug that gets another name takes its prices along under the new name.
create or replace function public._remember_drug_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public._drug_scope(new.name, new.strength) <> public._drug_scope(old.name, old.strength) then
    insert into public.price_names (clinic_id, scope, name, price, size)
    select n.clinic_id, public._drug_scope(new.name, new.strength), n.name, n.price, n.size
    from public.price_names n
    where n.clinic_id = new.clinic_id and n.scope = 'product:' || new.id
    on conflict (clinic_id, scope, name) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function public._remember_drug_name() from public, anon, authenticated;

drop trigger if exists services_remember_price on public.services;
create trigger services_remember_price
  after insert or update of name, price on public.services
  for each row execute function public._remember_service_price();

drop trigger if exists product_units_remember_price on public.product_units;
create trigger product_units_remember_price
  after insert or update of name, size, selling_price on public.product_units
  for each row execute function public._remember_unit_price();

drop trigger if exists products_remember_name on public.products;
create trigger products_remember_name
  after update of name, strength on public.products
  for each row execute function public._remember_drug_name();

-- Prices that exist today. Of two rows with one name, the newest counts.
insert into public.price_names (clinic_id, scope, name, price, size)
select distinct on (s.clinic_id, public._price_name(s.name))
  s.clinic_id, 'service', public._price_name(s.name), s.price, 1
from public.services s
where s.price is not null
order by s.clinic_id, public._price_name(s.name), s.active desc, s.seq desc
on conflict do nothing;

insert into public.price_names (clinic_id, scope, name, price, size)
select distinct on (u.clinic_id, x.scope, public._price_name(u.name))
  u.clinic_id, x.scope, public._price_name(u.name), u.selling_price, u.size
from public.product_units u
join public.products p on p.id = u.product_id
cross join lateral (values
  ('product:' || p.id), (public._drug_scope(p.name, p.strength))
) as x(scope)
where u.selling_price is not null
order by u.clinic_id, x.scope, public._price_name(u.name), u.active desc, u.seq desc
on conflict do nothing;

-- The newest price a unit name had, on this product or on a drug with the same name.
create or replace function public._unit_price_before(
  p_clinic_id uuid, p_product_id uuid, p_drug_scope text, p_unit_name text
)
returns public.price_names
language sql
stable
security definer
set search_path = ''
as $$
  select n.*
  from public.price_names n
  where n.clinic_id = p_clinic_id
    and n.scope in ('product:' || p_product_id, p_drug_scope)
    and n.name = public._price_name(p_unit_name)
  order by (n.scope = p_drug_scope) desc
  limit 1;
$$;
revoke all on function public._unit_price_before(uuid, uuid, text, text) from public, anon, authenticated;

-- One line in price_lists for a change made from the pages Services and Drugs.
create or replace function public._note_price_change(
  p_clinic_id uuid, p_staff_id uuid, p_seq bigint,
  p_status text, p_items jsonb, p_note text
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.price_lists (
    id, clinic_id, kind, status, items, note,
    entered_by, entered_at, decided_by, decided_at,
    created_by, created_at, seq
  )
  values (
    gen_random_uuid(), p_clinic_id, 'prices', p_status, p_items, p_note,
    p_staff_id, now(),
    case when p_status = 'waiting' then null else p_staff_id end,
    case when p_status = 'waiting' then null else now() end,
    p_staff_id, now(), p_seq
  );
$$;
revoke all on function public._note_price_change(uuid, uuid, bigint, text, jsonb, text) from public, anon, authenticated;

-- A confirmed list also brings the new size of a unit.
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
          size = coalesce((v_item->>'new_size')::integer, size),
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
  v_server_now timestamptz := now();
  v_status text;
  v_first_only boolean := true;
  v_before public.price_names%rowtype;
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
      if v_old_price is null and v_new_price is not null then
        -- No price now, but this name had one: that is a change, not a first price.
        select * into v_before from public.price_names n
        where n.clinic_id = p_clinic_id and n.scope = 'service'
          and n.name = public._price_name(v_name);
        if found and v_before.price <> v_new_price then
          v_old_price := v_before.price;
        end if;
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
      if v_old_price is null and v_new_price is not null then
        select b.* into v_before
        from public.product_units pu
        join public.products p on p.id = pu.product_id
        cross join lateral public._unit_price_before(
          p_clinic_id, p.id, public._drug_scope(p.name, p.strength), pu.name
        ) b
        where pu.id = v_target_id
          and (b.price <> v_new_price or b.size <> pu.size);
        if found and v_before.price is not null then
          v_old_price := v_before.price;
        end if;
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

  -- Always use server arrival time for entered_at / server_entered_at so a backdated
  -- client clock can never bypass the 3-day waiting period.
  insert into public.price_lists (
    id, clinic_id, kind, status, items, note,
    entered_by, entered_at, server_entered_at, decided_by, decided_at,
    created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_kind, v_status, v_clean_items, v_note,
    p_staff_id, v_server_now, v_server_now,
    case when v_status = 'waiting' then null else p_staff_id end,
    case when v_status = 'waiting' then null else v_server_now end,
    p_staff_id, coalesce(p_created_at, v_server_now), p_seq
  );
end;
$$;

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
  v_old_price integer;
  v_changed boolean := false;
  v_first boolean := false;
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

  v_keep_price := v_price;
  v_active_office := public._count_active_office_people(p_clinic_id);

  if v_found and v_existing.price is not null and v_price is distinct from v_existing.price then
    v_old_price := v_existing.price;
    v_changed := true;
  elsif v_price is not null and (
    not v_found
    or v_existing.price is null
    or public._price_name(v_existing.name) <> public._price_name(v_name)
  ) then
    -- A name that already had a price in this hospital, also on a service switched off or renamed.
    select n.price into v_old_price
    from public.price_names n
    where n.clinic_id = p_clinic_id and n.scope = 'service'
      and n.name = public._price_name(v_name);
    v_changed := found and v_old_price <> v_price;
    v_first := not found and (not v_found or v_existing.price is null);
  end if;

  if v_changed then
    if v_active_office > 1 then
      v_keep_price := v_old_price;
    end if;
    perform public._note_price_change(
      p_clinic_id, p_staff_id, p_seq,
      case when v_active_office <= 1 then 'one_person' else 'waiting' end,
      jsonb_build_array(jsonb_build_object(
        'target_type', 'service', 'target_id', v_id, 'name', v_name,
        'old_price', v_old_price, 'new_price', v_price
      )),
      'Queued from service edit'
    );
  elsif v_first and v_active_office > 1 then
    -- A first price counts at once. The others only get a line.
    perform public._note_price_change(
      p_clinic_id, p_staff_id, p_seq, 'confirmed',
      jsonb_build_array(jsonb_build_object(
        'target_type', 'service', 'target_id', v_id, 'name', v_name,
        'old_price', null, 'new_price', v_price
      )),
      'First price'
    );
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
  v_first_items jsonb := '[]'::jsonb;
  v_before public.price_names%rowtype;
  v_old_scope text;
  v_new_scope text;
  v_keep_size integer;
  v_unit_label text;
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

  v_new_scope := public._drug_scope(v_name, v_strength);
  select public._drug_scope(p.name, p.strength) into v_old_scope
  from public.products p where p.id = v_id;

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

    v_keep_price := v_unit_price;
    v_keep_size := v_unit_size;
    v_unit_label := concat_ws(' ', v_name, v_strength) || ' (' || v_unit_name || ')';

    if v_unit_found and v_existing_unit.selling_price is not null and (
      v_unit_price is distinct from v_existing_unit.selling_price
      or v_unit_size is distinct from v_existing_unit.size
    ) then
      -- Another price, or another size for the same price.
      v_price_items := v_price_items || jsonb_build_array(jsonb_build_object(
        'target_type', 'product_unit',
        'target_id', v_unit_id,
        'name', v_unit_label,
        'old_price', v_existing_unit.selling_price,
        'new_price', v_unit_price
      ) || case when v_unit_size = v_existing_unit.size then '{}'::jsonb
        else jsonb_build_object('old_size', v_existing_unit.size, 'new_size', v_unit_size) end);
      if v_active_office > 1 then
        v_keep_price := v_existing_unit.selling_price;
        v_keep_size := v_existing_unit.size;
      end if;
    elsif v_unit_price is not null and (
      not v_unit_found
      or v_existing_unit.selling_price is null
      or public._price_name(v_existing_unit.name) <> public._price_name(v_unit_name)
      or v_old_scope is distinct from v_new_scope
    ) then
      select * into v_before
      from public._unit_price_before(p_clinic_id, v_id, v_new_scope, v_unit_name);
      if v_before.price is null then
        if not v_unit_found or v_existing_unit.selling_price is null then
          v_first_items := v_first_items || jsonb_build_array(jsonb_build_object(
            'target_type', 'product_unit',
            'target_id', v_unit_id,
            'name', v_unit_label,
            'old_price', null,
            'new_price', v_unit_price
          ));
        end if;
      elsif v_before.price <> v_unit_price or v_before.size <> v_unit_size then
        -- This drug already had a unit with this name: a price change, not a first price.
        v_price_items := v_price_items || jsonb_build_array(jsonb_build_object(
          'target_type', 'product_unit',
          'target_id', v_unit_id,
          'name', v_unit_label,
          'old_price', v_before.price,
          'new_price', v_unit_price
        ) || case when v_before.size = v_unit_size then '{}'::jsonb
          else jsonb_build_object('old_size', v_before.size, 'new_size', v_unit_size) end);
        if v_active_office > 1 then
          -- The old price fits only the old size. Otherwise the price is needed until the second yes.
          v_keep_price := case when v_before.size = v_unit_size then v_before.price end;
        end if;
      end if;
    end if;

    insert into public.product_units (
      id, clinic_id, product_id, name, size, selling_price, active, created_by, seq
    )
    values (
      v_unit_id, p_clinic_id, v_id, v_unit_name, v_keep_size, v_keep_price,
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
    perform public._note_price_change(
      p_clinic_id, p_staff_id, p_seq,
      case when v_active_office <= 1 then 'one_person' else 'waiting' end,
      v_price_items, 'Queued from product edit'
    );
  end if;
  if jsonb_array_length(v_first_items) > 0 and v_active_office > 1 then
    perform public._note_price_change(
      p_clinic_id, p_staff_id, p_seq, 'confirmed', v_first_items, 'First price'
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- #2, #3: the state before the change belongs to the request
-- ---------------------------------------------------------------------------
alter table public.staff_requests
  add column if not exists previous_roles text[],
  add column if not exists previous_active boolean,
  add column if not exists previous_undone_by_director boolean;

create or replace function public.op_staff_request_ask(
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
  v_action text;
  v_target_id uuid;
  v_full_name text;
  v_username text;
  v_roles text[];
  v_role text;
  v_now timestamptz := coalesce(p_created_at, now());
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'action', 'target_staff_id', 'full_name', 'username', 'roles'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_action := btrim(coalesce(p_payload->>'action', 'add'));
  v_target_id := nullif(btrim(coalesce(p_payload->>'target_staff_id', '')), '')::uuid;
  v_full_name := btrim(coalesce(p_payload->>'full_name', ''));
  v_username := lower(btrim(coalesce(p_payload->>'username', '')));

  if v_id is null
     or v_action not in ('add', 'set_roles', 'deactivate', 'activate')
     or v_full_name = ''
     or length(v_full_name) > 120
     or v_username = ''
     or length(v_username) > 40
     or jsonb_typeof(p_payload->'roles') <> 'array'
     or jsonb_array_length(p_payload->'roles') = 0
  then
    raise exception 'invalid_content';
  end if;

  select array_agg(distinct lower(btrim(x))) into v_roles
  from jsonb_array_elements_text(p_payload->'roles') as x
  where btrim(x) <> '';

  if v_roles is null or array_length(v_roles, 1) = 0 then
    raise exception 'invalid_content';
  end if;

  -- Only the four simple roles may be requested through this flow.
  foreach v_role in array v_roles loop
    if v_role not in ('cashier', 'pharmacist', 'storekeeper', 'viewer') then
      raise exception 'simple_roles_only';
    end if;
  end loop;

  if v_action <> 'add' and v_target_id is null then
    raise exception 'invalid_content';
  end if;

  if v_target_id is not null and not exists (
    select 1 from public.staff s where s.id = v_target_id and s.clinic_id = p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.staff_requests (
    id, clinic_id, action, target_staff_id, full_name, username, roles,
    status, asked_by, asked_at, created_by, created_at, seq,
    previous_roles, previous_active, previous_undone_by_director
  )
  values (
    v_id, p_clinic_id, v_action, v_target_id, v_full_name, v_username, v_roles,
    'waiting', p_staff_id, v_now, p_staff_id, v_now, p_seq,
    (select s.roles from public.staff s where s.id = v_target_id),
    (select s.active from public.staff s where s.id = v_target_id),
    (select s.undone_by_director from public.staff s where s.id = v_target_id)
  );
end;
$$;

create or replace function public.op_staff_request_approve(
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
  v_row public.staff_requests%rowtype;
begin
  perform public._assert_json_keys(p_payload, array['id']);
  v_id := (p_payload->>'id')::uuid;
  if v_id is null then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.staff_requests where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'waiting' then
    raise exception 'request_already_answered';
  end if;

  -- New roles and switching off need no password, so the yes of the Director does them at once.
  if v_row.action = 'set_roles' then
    update public.staff set roles = v_row.roles, seq = p_seq
    where id = v_row.target_staff_id and clinic_id = p_clinic_id;
  elsif v_row.action = 'deactivate' then
    update public.staff set active = false, seq = p_seq
    where id = v_row.target_staff_id and clinic_id = p_clinic_id;
  end if;

  update public.staff_requests
  set status = case when v_row.action in ('set_roles', 'deactivate') then 'used' else 'approved' end,
      decided_by = p_staff_id,
      decided_at = coalesce(p_created_at, now()),
      seq = p_seq
  where id = v_id;
end;
$$;

create or replace function public.op_staff_request_undo(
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
  v_row public.staff_requests%rowtype;
  v_staff public.staff%rowtype;
  v_later uuid;
  v_active boolean;
begin
  perform public._assert_json_keys(p_payload, array['id', 'reason']);
  v_id := (p_payload->>'id')::uuid;
  v_reason := nullif(btrim(coalesce(p_payload->>'reason', '')), '');
  if v_id is null then
    raise exception 'invalid_content';
  end if;
  if v_reason is not null and length(v_reason) > 240 then
    raise exception 'invalid_content';
  end if;

  select * into v_row from public.staff_requests where id = v_id for update;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_row.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_row.status <> 'approved_away' then
    raise exception 'request_already_answered';
  end if;

  if v_row.target_staff_id is not null then
    select * into v_staff from public.staff
    where id = v_row.target_staff_id and clinic_id = p_clinic_id
    for update;

    -- A later change of the same kind that the Director has not answered yet stands on this one.
    -- It keeps counting; undoing it later then goes back to the state before this one.
    select r.id into v_later
    from public.staff_requests r
    where r.clinic_id = p_clinic_id
      and r.target_staff_id = v_row.target_staff_id
      and r.status = 'approved_away'
      and (r.asked_at, r.id) > (v_row.asked_at, v_row.id)
      and (r.action = v_row.action
        or (r.action in ('activate', 'deactivate') and v_row.action in ('activate', 'deactivate')))
    order by r.asked_at, r.id
    limit 1;

    if v_row.action = 'add' or (v_row.action = 'set_roles' and v_row.previous_roles is null) then
      update public.staff
      set active = false, undone_by_director = true, seq = p_seq
      where id = v_staff.id;
    elsif v_later is not null then
      update public.staff_requests
      set previous_roles = case when v_row.action = 'set_roles' then v_row.previous_roles else previous_roles end,
          previous_active = case when v_row.action = 'set_roles' then previous_active
            else coalesce(v_row.previous_active, v_row.action = 'deactivate') end,
          seq = p_seq
      where id = v_later;
    elsif v_row.action = 'set_roles' then
      -- Roles the Director has given since then stay.
      if public._sorted_roles(v_staff.roles) = public._sorted_roles(v_row.roles) then
        update public.staff
        set roles = v_row.previous_roles, seq = p_seq
        where id = v_staff.id;
      end if;
    else
      v_active := coalesce(v_row.previous_active, v_row.action = 'deactivate');
      update public.staff
      set active = v_active,
          -- Switched off again by the Director: only the Director switches this person on.
          undone_by_director = case when v_active then coalesce(v_row.previous_undone_by_director, false) else true end,
          seq = p_seq
      where id = v_staff.id;
    end if;
  end if;

  update public.staff_requests
  set status = 'undone',
      decided_by = p_staff_id,
      decided_at = coalesce(p_created_at, now()),
      decision_reason = v_reason,
      seq = p_seq
  where id = v_id;
end;
$$;

create or replace function public.admin_set_staff_roles_with_request(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_roles text[],
  p_approve_away boolean default false,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_target public.staff%rowtype;
  v_staff public.staff%rowtype;
  v_req public.staff_requests%rowtype;
  v_op_id uuid := extensions.gen_random_uuid();
  v_clean_roles text[] := public._sorted_roles(p_roles);
  v_now timestamptz := now();
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  if not found then
    raise exception 'clinic_not_found';
  end if;

  select * into v_target
  from public.staff
  where id = p_staff_id and clinic_id = p_clinic_id
  for update;

  if not found then
    raise exception 'staff_not_found';
  end if;

  if p_request_id is not null then
    select * into v_req from public.staff_requests where id = p_request_id for update;
    if not found or v_req.clinic_id <> p_clinic_id then
      raise exception 'request_not_found';
    end if;
    if v_req.status <> 'approved' then
      raise exception 'request_already_answered';
    end if;
    if v_req.action <> 'set_roles' or v_req.target_staff_id <> p_staff_id or public._sorted_roles(v_req.roles) <> v_clean_roles then
      raise exception 'request_mismatch';
    end if;
    if v_req.asked_by <> p_actor_staff_id then
      raise exception 'request_wrong_owner';
    end if;
  end if;

  update public.clinics set last_seq = v_new_seq where id = p_clinic_id;

  update public.staff
  set roles = v_clean_roles,
      seq = v_new_seq
  where id = p_staff_id and clinic_id = p_clinic_id
  returning * into v_staff;

  if not found then
    raise exception 'staff_not_found';
  end if;

  if p_request_id is not null then
    update public.staff_requests set status = 'used', seq = v_new_seq,
      previous_roles = v_target.roles, previous_active = v_target.active where id = p_request_id;
  elsif p_approve_away then
    insert into public.staff_requests (
      id, clinic_id, action, target_staff_id, full_name, username, roles,
      status, asked_by, asked_at, created_by, created_at, seq,
      previous_roles, previous_active, previous_undone_by_director
    )
    values (
      extensions.gen_random_uuid(), p_clinic_id, 'set_roles', v_staff.id,
      v_staff.full_name, v_staff.username, v_clean_roles,
      'approved_away', p_actor_staff_id, v_now, p_actor_staff_id, v_now, v_new_seq,
      v_target.roles, v_target.active, v_target.undone_by_director
    );
  end if;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'roles', v_staff.roles,
    'approve_away', p_approve_away,
    'request_id', p_request_id
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.set_roles', v_content, p_actor_staff_id, null, v_now,
    v_new_seq, 'ok', null, v_res
  );

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;
revoke all on function public.admin_set_staff_roles_with_request(uuid, uuid, uuid, text[], boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_set_staff_roles_with_request(uuid, uuid, uuid, text[], boolean, uuid) to service_role;

create or replace function public.admin_set_staff_active_with_request(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_active boolean,
  p_approve_away boolean default false,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_target public.staff%rowtype;
  v_staff public.staff%rowtype;
  v_req public.staff_requests%rowtype;
  v_op_id uuid := extensions.gen_random_uuid();
  v_now timestamptz := now();
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  if not found then
    raise exception 'clinic_not_found';
  end if;

  select * into v_target
  from public.staff
  where id = p_staff_id and clinic_id = p_clinic_id
  for update;

  if not found then
    raise exception 'staff_not_found';
  end if;

  if p_request_id is not null then
    select * into v_req from public.staff_requests where id = p_request_id for update;
    if not found or v_req.clinic_id <> p_clinic_id then
      raise exception 'request_not_found';
    end if;
    if v_req.status <> 'approved' then
      raise exception 'request_already_answered';
    end if;
    if v_req.action <> 'deactivate' or v_req.target_staff_id <> p_staff_id then
      raise exception 'request_mismatch';
    end if;
    if v_req.asked_by <> p_actor_staff_id then
      raise exception 'request_wrong_owner';
    end if;
  end if;

  update public.clinics set last_seq = v_new_seq where id = p_clinic_id;

  update public.staff
  set active = p_active,
      seq = v_new_seq
  where id = p_staff_id and clinic_id = p_clinic_id
  returning * into v_staff;

  if not found then
    raise exception 'staff_not_found';
  end if;

  if p_request_id is not null then
    update public.staff_requests set status = 'used', seq = v_new_seq,
      previous_roles = v_target.roles, previous_active = v_target.active where id = p_request_id;
  elsif p_approve_away then
    insert into public.staff_requests (
      id, clinic_id, action, target_staff_id, full_name, username, roles,
      status, asked_by, asked_at, created_by, created_at, seq,
      previous_roles, previous_active, previous_undone_by_director
    )
    values (
      extensions.gen_random_uuid(), p_clinic_id, 'deactivate', v_staff.id,
      v_staff.full_name, v_staff.username, v_staff.roles,
      'approved_away', p_actor_staff_id, v_now, p_actor_staff_id, v_now, v_new_seq,
      v_target.roles, v_target.active, v_target.undone_by_director
    );
  end if;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'active', p_active,
    'approve_away', p_approve_away,
    'request_id', p_request_id
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.set_active', v_content, p_actor_staff_id, null, v_now,
    v_new_seq, 'ok', null, v_res
  );

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;
revoke all on function public.admin_set_staff_active_with_request(uuid, uuid, uuid, boolean, boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_set_staff_active_with_request(uuid, uuid, uuid, boolean, boolean, uuid) to service_role;

create or replace function public.admin_activate_staff_with_request(
  p_clinic_id uuid,
  p_actor_staff_id uuid,
  p_staff_id uuid,
  p_must_change_password boolean default true,
  p_is_director boolean default true,
  p_approve_away boolean default false,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_seq bigint;
  v_target public.staff%rowtype;
  v_staff public.staff%rowtype;
  v_req public.staff_requests%rowtype;
  v_op_id uuid := extensions.gen_random_uuid();
  v_now timestamptz := now();
  v_content jsonb;
  v_res jsonb;
begin
  perform public._require_service_caller();

  select last_seq + 1 into v_new_seq
  from public.clinics
  where id = p_clinic_id
  for update;

  if not found then
    raise exception 'clinic_not_found';
  end if;

  select * into v_target
  from public.staff
  where id = p_staff_id and clinic_id = p_clinic_id
  for update;

  if not found then
    raise exception 'staff_not_found';
  end if;

  -- #5: a working person never gets a new password by mistake.
  if v_target.active then
    raise exception 'staff_already_active';
  end if;

  if not p_is_director and v_target.undone_by_director then
    raise exception 'director_only_reactivate';
  end if;

  if p_request_id is not null then
    select * into v_req from public.staff_requests where id = p_request_id for update;
    if not found or v_req.clinic_id <> p_clinic_id then
      raise exception 'request_not_found';
    end if;
    if v_req.status <> 'approved' then
      raise exception 'request_already_answered';
    end if;
    if v_req.action <> 'activate' or v_req.target_staff_id <> p_staff_id then
      raise exception 'request_mismatch';
    end if;
    if v_req.asked_by <> p_actor_staff_id then
      raise exception 'request_wrong_owner';
    end if;
  end if;

  update public.clinics set last_seq = v_new_seq where id = p_clinic_id;

  update public.staff
  set active = true,
      must_change_password = coalesce(p_must_change_password, true),
      undone_by_director = case when p_is_director then false else undone_by_director end,
      seq = v_new_seq
  where id = p_staff_id and clinic_id = p_clinic_id
  returning * into v_staff;

  if p_request_id is not null then
    update public.staff_requests set status = 'used', seq = v_new_seq where id = p_request_id;
  elsif p_approve_away then
    insert into public.staff_requests (
      id, clinic_id, action, target_staff_id, full_name, username, roles,
      status, asked_by, asked_at, created_by, created_at, seq,
      previous_roles, previous_active, previous_undone_by_director
    )
    values (
      extensions.gen_random_uuid(), p_clinic_id, 'activate', v_staff.id,
      v_staff.full_name, v_staff.username, v_staff.roles,
      'approved_away', p_actor_staff_id, v_now, p_actor_staff_id, v_now, v_new_seq,
      v_target.roles, v_target.active, v_target.undone_by_director
    );
  end if;

  v_content := jsonb_build_object(
    'actor_staff_id', p_actor_staff_id,
    'target_staff_id', v_staff.id,
    'target_username', v_staff.username,
    'active', true,
    'approve_away', p_approve_away,
    'request_id', p_request_id
  );
  v_res := jsonb_build_object('op_id', v_op_id, 'status', 'ok', 'seq', v_new_seq);

  insert into public.ops (
    id, clinic_id, type, content, staff_id, device_id, device_time,
    seq, status, reason, result
  )
  values (
    v_op_id, p_clinic_id, 'staff.activate', v_content, p_actor_staff_id, null, v_now,
    v_new_seq, 'ok', null, v_res
  );

  perform realtime.send(
    jsonb_build_object('seq', v_new_seq),
    'clinic_change',
    'clinic:' || p_clinic_id::text,
    true
  );

  return to_jsonb(v_staff);
end;
$$;
revoke all on function public.admin_activate_staff_with_request(uuid, uuid, uuid, boolean, boolean, boolean, uuid) from public, anon, authenticated;
grant execute on function public.admin_activate_staff_with_request(uuid, uuid, uuid, boolean, boolean, boolean, uuid) to service_role;

revoke all on function public._apply_price_list_items(uuid, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.op_service_save(uuid, uuid, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.op_product_save(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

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
  delete from public.price_names where clinic_id = v_clinic_id;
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
