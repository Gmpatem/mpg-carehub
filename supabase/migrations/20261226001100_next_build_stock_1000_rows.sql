-- Next build #13: raise line limit from 100 to 1,000 for stock.receive, stock.transfer, stock.give, stock.count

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
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 1000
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
  v_request_id uuid;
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
    'document_id', 'doc_date', 'direction', 'note', 'lines', 'request_id'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_doc_date := (p_payload->>'doc_date')::date;
  v_direction := btrim(coalesce(p_payload->>'direction', ''));
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_request_id := nullif(btrim(coalesce(p_payload->>'request_id', '')), '')::uuid;
  v_lines := p_payload->'lines';

  if v_doc_id is null or v_doc_date is null
     or v_direction not in ('to_pharmacy', 'to_store')
     or (v_note is not null and length(v_note) > 500)
     or v_lines is null or jsonb_typeof(v_lines) <> 'array'
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 1000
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

  if v_request_id is not null then
    update public.stock_requests
    set status = 'sent',
        closed_by = p_staff_id,
        closed_at = coalesce(p_created_at, now()),
        document_id = v_doc_id,
        seq = p_seq
    where id = v_request_id
      and clinic_id = p_clinic_id
      and status = 'open';
  end if;
end;
$$;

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
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 1000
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
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 1000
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
