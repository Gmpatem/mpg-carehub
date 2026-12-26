-- Next build Part C (#14-#18): stock_count_lines, stock_checks, taken_by, self_counted, stock.confirm_transfer, stock.check

-- 1. Role permissions
insert into public.role_permissions (role_code, action) values
  ('accountant', 'stock.count'),
  ('treasurer', 'stock.count'),
  ('admin', 'stock.count'),
  ('pharmacist', 'stock.confirm_transfer'),
  ('accountant', 'stock.check'),
  ('treasurer', 'stock.check'),
  ('admin', 'stock.check')
on conflict do nothing;

-- 2. New columns on stock_documents (#14, #15, #16)
alter table public.stock_documents
  add column if not exists taken_by text check (taken_by is null or length(taken_by) <= 80),
  add column if not exists self_counted boolean not null default false,
  add column if not exists transfer_confirmed_by uuid references public.staff(id),
  add column if not exists transfer_confirmed_at timestamptz,
  add column if not exists transfer_confirmed_note text check (transfer_confirmed_note is null or length(transfer_confirmed_note) <= 500),
  add column if not exists transfer_confirm_diff integer;

-- 3. Immutable stock_count_lines (#14)
create table if not exists public.stock_count_lines (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id),
  document_id uuid not null references public.stock_documents(id),
  product_id uuid not null references public.products(id),
  batch_id uuid not null references public.batches(id),
  location text not null check (location in ('store', 'pharmacy')),
  expected_quantity integer not null,
  first_counted_quantity integer not null check (first_counted_quantity >= 0),
  counted_quantity integer not null check (counted_quantity >= 0),
  reason text check (reason is null or reason in ('found_after_recount', 'given_without_record', 'broken_or_expired', 'not_known')),
  self_counted boolean not null default false,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index if not exists stock_count_lines_clinic_id_seq_idx
  on public.stock_count_lines (clinic_id, seq);
create index if not exists stock_count_lines_clinic_id_doc_idx
  on public.stock_count_lines (clinic_id, document_id);
create index if not exists stock_count_lines_clinic_id_product_idx
  on public.stock_count_lines (clinic_id, product_id, created_at desc);

create or replace function public.enforce_stock_count_line_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'immutable_record';
end;
$$;
revoke all on function public.enforce_stock_count_line_immutability() from public, anon, authenticated;

drop trigger if exists stock_count_lines_immutable on public.stock_count_lines;
create trigger stock_count_lines_immutable
  before update or delete on public.stock_count_lines
  for each row execute function public.enforce_stock_count_line_immutability();

alter table public.stock_count_lines enable row level security;
drop policy if exists stock_count_lines_select on public.stock_count_lines;
create policy stock_count_lines_select on public.stock_count_lines
  for select to authenticated
  using (clinic_id = public.current_active_staff_clinic_id());
revoke all on public.stock_count_lines from anon, public;
grant select on public.stock_count_lines to authenticated;

-- 4. Immutable stock_checks (#18)
create table if not exists public.stock_checks (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id),
  target_kind text not null check (target_kind in ('delivery', 'fix_delivery', 'transfer', 'count', 'remove', 'return')),
  target_id uuid not null,
  verdict text not null check (verdict in ('ok', 'problem')),
  remark text check (remark is null or length(remark) <= 500),
  checked_by uuid not null references public.staff(id),
  checked_at timestamptz not null default now(),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index if not exists stock_checks_clinic_id_seq_idx
  on public.stock_checks (clinic_id, seq);
create index if not exists stock_checks_clinic_id_target_idx
  on public.stock_checks (clinic_id, target_kind, target_id, checked_at desc);

create or replace function public.enforce_stock_check_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'immutable_record';
end;
$$;
revoke all on function public.enforce_stock_check_immutability() from public, anon, authenticated;

drop trigger if exists stock_checks_immutable on public.stock_checks;
create trigger stock_checks_immutable
  before update or delete on public.stock_checks
  for each row execute function public.enforce_stock_check_immutability();

alter table public.stock_checks enable row level security;
drop policy if exists stock_checks_select on public.stock_checks;
create policy stock_checks_select on public.stock_checks
  for select to authenticated
  using (clinic_id = public.current_active_staff_clinic_id());
revoke all on public.stock_checks from anon, public;
grant select on public.stock_checks to authenticated;

-- 5. Updated op_stock_give accepting optional taken_by (#16)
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
  v_taken_by text;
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
    'document_id', 'doc_date', 'department', 'taken_by', 'note', 'lines'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_doc_date := (p_payload->>'doc_date')::date;
  v_department := btrim(coalesce(p_payload->>'department', ''));
  v_taken_by := nullif(btrim(coalesce(p_payload->>'taken_by', '')), '');
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_lines := p_payload->'lines';

  if v_doc_id is null or v_doc_date is null
     or v_department not in ('ward', 'laboratory', 'theatre', 'emergency', 'other')
     or (v_taken_by is not null and length(v_taken_by) > 80)
     or (v_note is not null and length(v_note) > 500)
     or v_lines is null or jsonb_typeof(v_lines) <> 'array'
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 1000
  then
    raise exception 'invalid_content';
  end if;

  insert into public.stock_documents (
    id, clinic_id, kind, doc_date, location, department, taken_by, note, created_by, created_at, seq
  )
  values (
    v_doc_id, p_clinic_id, 'given', v_doc_date, 'store', v_department, v_taken_by, v_note,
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

-- 6. Updated op_stock_count writing stock_count_lines for every row + self_counted (#14)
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
  v_line_id uuid;
  v_product_id uuid;
  v_batch_id uuid;
  v_resolved_batch_id uuid;
  v_batch_number text;
  v_expiry_date date;
  v_is_not_known boolean;
  v_expected integer;
  v_first_counted integer;
  v_counted integer;
  v_reason text;
  v_diff integer;
  v_prod_clinic uuid;
  v_self_counted boolean := false;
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
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 1000
  then
    raise exception 'invalid_content';
  end if;

  if v_location = 'store' then
    select exists (
      select 1 from public.staff s
      where s.id = p_staff_id and s.clinic_id = p_clinic_id and 'storekeeper' = any(s.roles)
    ) into v_self_counted;
  elsif v_location = 'pharmacy' then
    select exists (
      select 1 from public.staff s
      where s.id = p_staff_id and s.clinic_id = p_clinic_id and 'pharmacist' = any(s.roles)
    ) into v_self_counted;
  end if;

  insert into public.stock_documents (
    id, clinic_id, kind, doc_date, location, note, self_counted, created_by, created_at, seq
  )
  values (
    v_doc_id, p_clinic_id, 'count', v_doc_date, v_location, v_note, v_self_counted,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    perform public._assert_json_keys(v_line, array[
      'movement_id', 'line_id', 'product_id', 'batch_id', 'batch_number', 'expiry_date',
      'is_not_known', 'expected_quantity', 'first_counted_quantity', 'counted_quantity', 'reason'
    ]);

    v_mov_id := (v_line->>'movement_id')::uuid;
    v_line_id := coalesce(nullif(btrim(coalesce(v_line->>'line_id', '')), '')::uuid, v_mov_id);
    v_product_id := (v_line->>'product_id')::uuid;
    v_batch_id := (v_line->>'batch_id')::uuid;
    v_batch_number := nullif(btrim(coalesce(v_line->>'batch_number', '')), '');
    v_expiry_date := nullif(btrim(coalesce(v_line->>'expiry_date', '')), '')::date;
    v_is_not_known := coalesce((v_line->>'is_not_known')::boolean, false);
    v_expected := (v_line->>'expected_quantity')::integer;
    v_counted := (v_line->>'counted_quantity')::integer;
    v_first_counted := coalesce(
      nullif(btrim(coalesce(v_line->>'first_counted_quantity', '')), '')::integer,
      v_counted
    );
    v_reason := nullif(btrim(coalesce(v_line->>'reason', '')), '');

    if v_mov_id is null or v_product_id is null or v_batch_id is null
       or v_expected is null or v_counted is null or v_counted < 0
       or v_first_counted < 0
       or (v_reason is not null and v_reason not in ('found_after_recount', 'given_without_record', 'broken_or_expired', 'not_known'))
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

    insert into public.stock_count_lines (
      id, clinic_id, document_id, product_id, batch_id, location,
      expected_quantity, first_counted_quantity, counted_quantity, reason,
      self_counted, created_by, created_at, seq
    )
    values (
      v_line_id, p_clinic_id, v_doc_id, v_product_id, v_resolved_batch_id, v_location,
      v_expected, v_first_counted, v_counted, v_reason,
      v_self_counted, p_staff_id, coalesce(p_created_at, now()), p_seq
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

-- 7. New op_stock_confirm_transfer (#15)
create or replace function public.op_stock_confirm_transfer(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_device_id uuid,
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
  v_note text;
  v_lines jsonb;
  v_line jsonb;
  v_doc public.stock_documents%rowtype;
  v_product_id uuid;
  v_batch_id uuid;
  v_sent_qty integer;
  v_arrived_qty integer;
  v_diff integer;
  v_total_diff integer := 0;
  v_out_mov_id uuid;
  v_in_mov_id uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'document_id', 'note', 'lines'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_lines := p_payload->'lines';

  if v_doc_id is null
     or (v_note is not null and length(v_note) > 500)
     or v_lines is null or jsonb_typeof(v_lines) <> 'array'
  then
    raise exception 'invalid_content';
  end if;

  select * into v_doc from public.stock_documents where id = v_doc_id for update;
  if not found then
    raise exception 'document_not_found';
  end if;
  if v_doc.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_doc.kind <> 'transfer' or v_doc.location <> 'pharmacy' then
    raise exception 'invalid_content';
  end if;
  if v_doc.created_by = p_staff_id then
    raise exception 'own_transfer_forbidden';
  end if;

  -- Second offline confirmation: keep and flag, change NO stock.
  if v_doc.transfer_confirmed_at is not null then
    insert into public.issues (
      clinic_id, kind, record_id, details, created_by, seq
    )
    values (
      p_clinic_id,
      'transfer_confirmed_twice',
      v_doc_id,
      jsonb_build_object(
        'document_id', v_doc_id,
        'first_confirmed_by', v_doc.transfer_confirmed_by,
        'second_confirmed_by', p_staff_id,
        'device_id', p_device_id
      ),
      p_staff_id,
      p_seq
    );
    return;
  end if;

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    perform public._assert_json_keys(v_line, array[
      'product_id', 'batch_id', 'sent_quantity', 'arrived_quantity',
      'out_movement_id', 'in_movement_id'
    ]);

    v_product_id := (v_line->>'product_id')::uuid;
    v_batch_id := (v_line->>'batch_id')::uuid;
    v_sent_qty := (v_line->>'sent_quantity')::integer;
    v_arrived_qty := (v_line->>'arrived_quantity')::integer;
    v_out_mov_id := nullif(btrim(coalesce(v_line->>'out_movement_id', '')), '')::uuid;
    v_in_mov_id := nullif(btrim(coalesce(v_line->>'in_movement_id', '')), '')::uuid;

    if v_product_id is null or v_batch_id is null
       or v_sent_qty is null or v_sent_qty < 0
       or v_arrived_qty is null or v_arrived_qty < 0
    then
      raise exception 'invalid_content';
    end if;

    v_diff := v_arrived_qty - v_sent_qty;
    v_total_diff := v_total_diff + v_diff;

    -- Positive diff means more arrived than sent (take extra from store, add to pharmacy).
    -- Negative diff means fewer arrived than sent (put missing back in store, subtract from pharmacy).
    if v_diff <> 0 then
      if v_out_mov_id is null or v_in_mov_id is null then
        raise exception 'invalid_content';
      end if;

      insert into public.stock_movements (
        id, clinic_id, product_id, batch_id, location, quantity, kind,
        document_id, note, created_by, created_at, seq
      )
      values (
        v_out_mov_id, p_clinic_id, v_product_id, v_batch_id, 'store', -v_diff, 'transfer',
        v_doc_id, v_note, p_staff_id, coalesce(p_created_at, now()), p_seq
      );

      insert into public.stock_movements (
        id, clinic_id, product_id, batch_id, location, quantity, kind,
        document_id, note, created_by, created_at, seq
      )
      values (
        v_in_mov_id, p_clinic_id, v_product_id, v_batch_id, 'pharmacy', v_diff, 'transfer',
        v_doc_id, v_note, p_staff_id, coalesce(p_created_at, now()), p_seq
      );

      perform public._adjust_stock_level(
        p_clinic_id, v_product_id, v_batch_id, 'store', -v_diff, p_staff_id, p_seq
      );
      perform public._adjust_stock_level(
        p_clinic_id, v_product_id, v_batch_id, 'pharmacy', v_diff, p_staff_id, p_seq
      );
    end if;
  end loop;

  update public.stock_documents
  set transfer_confirmed_by = p_staff_id,
      transfer_confirmed_at = coalesce(p_created_at, now()),
      transfer_confirmed_note = v_note,
      transfer_confirm_diff = v_total_diff,
      seq = p_seq
  where id = v_doc_id;
end;
$$;
revoke all on function public.op_stock_confirm_transfer(uuid, uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 8. New op_stock_check (#18)
create or replace function public.op_stock_check(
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
  v_target_id uuid;
  v_verdict text;
  v_remark text;
  v_author_id uuid;
  v_target_clinic uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'target_kind', 'target_id', 'verdict', 'remark'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_kind := btrim(coalesce(p_payload->>'target_kind', ''));
  v_target_id := (p_payload->>'target_id')::uuid;
  v_verdict := btrim(coalesce(p_payload->>'verdict', ''));
  v_remark := nullif(btrim(coalesce(p_payload->>'remark', '')), '');

  if v_id is null or v_target_id is null
     or v_kind not in ('delivery', 'fix_delivery', 'transfer', 'count', 'remove', 'return')
     or v_verdict not in ('ok', 'problem')
     or (v_remark is not null and length(v_remark) > 500)
  then
    raise exception 'invalid_content';
  end if;

  if v_verdict = 'problem' and v_remark is null then
    raise exception 'reason_required';
  end if;

  if v_kind = 'return' then
    select d.clinic_id, d.created_by into v_target_clinic, v_author_id
    from public.dispenses d where d.id = v_target_id;
  else
    select d.clinic_id, d.created_by into v_target_clinic, v_author_id
    from public.stock_documents d where d.id = v_target_id;
  end if;

  if not found then
    raise exception 'document_not_found';
  end if;
  if v_target_clinic <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_author_id = p_staff_id then
    raise exception 'own_work_forbidden';
  end if;

  insert into public.stock_checks (
    id, clinic_id, target_kind, target_id, verdict, remark,
    checked_by, checked_at, created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_kind, v_target_id, v_verdict, v_remark,
    p_staff_id, coalesce(p_created_at, now()), p_staff_id, coalesce(p_created_at, now()), p_seq
  );
end;
$$;
revoke all on function public.op_stock_check(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- 9. Updated push_ops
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
        'reason_required',
        'product_already_exists'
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

-- 10. Updated pull_changes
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
