-- Next build #11: Phone for the store device kind + filtered pull_changes

alter table public.devices
  add column if not exists device_kind text not null default 'computer'
  check (device_kind in ('computer', 'store_phone'));

drop function if exists public.register_device(text, text, text, uuid, integer);

create or replace function public.register_device(
  p_hospital_code text,
  p_label text,
  p_department text,
  p_device_id uuid default null,
  p_device_number integer default null,
  p_device_kind text default 'computer'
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
  v_kind text;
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
  v_kind := btrim(coalesce(p_device_kind, 'computer'));
  if v_kind not in ('computer', 'store_phone') then
    raise exception 'invalid_device_kind';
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
          device_kind = v_kind,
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
        id, clinic_id, device_number, label, department, device_kind, created_by, seq
      )
      values (
        p_device_id, v_ctx.clinic_id, p_device_number, v_label, v_dept, v_kind, v_ctx.staff_id, v_new_seq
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
      clinic_id, device_number, label, department, device_kind, created_by, seq
    )
    values (
      v_ctx.clinic_id, v_dev_num, v_label, v_dept, v_kind, v_ctx.staff_id, v_new_seq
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

revoke all on function public.register_device(text, text, text, uuid, integer, text) from public, anon;
grant execute on function public.register_device(text, text, text, uuid, integer, text) to authenticated;

drop function if exists public.pull_changes(text, bigint, integer, uuid);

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

  if btrim(coalesce(p_device_kind, '')) = 'store_phone' then
    v_is_store_phone := true;
  elsif p_device_id is not null and p_device_kind is null then
    select (d.device_kind = 'store_phone') into v_is_store_phone
    from public.devices d
    where d.id = p_device_id and d.clinic_id = v_ctx.clinic_id;
    v_is_store_phone := coalesce(v_is_store_phone, false);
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
    (select 'batches'::text, t.seq, to_jsonb(t) from public.batches t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_documents'::text, t.seq, to_jsonb(t) from public.stock_documents t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_requests'::text, t.seq, to_jsonb(t) from public.stock_requests t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'dispenses'::text, t.seq, to_jsonb(t) from public.dispenses t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_movements'::text, t.seq, to_jsonb(t) from public.stock_movements t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_levels'::text, t.seq, to_jsonb(t) from public.stock_levels t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'issues'::text, t.seq, to_jsonb(t) from public.issues t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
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
    select 'batches', t.seq, to_jsonb(t) from public.batches t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_documents', t.seq, to_jsonb(t) from public.stock_documents t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_requests', t.seq, to_jsonb(t) from public.stock_requests t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'dispenses', t.seq, to_jsonb(t) from public.dispenses t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_movements', t.seq, to_jsonb(t) from public.stock_movements t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_levels', t.seq, to_jsonb(t) from public.stock_levels t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'issues', t.seq, to_jsonb(t) from public.issues t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq;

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

