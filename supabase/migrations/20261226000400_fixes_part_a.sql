-- Part A Fix 1: stock.opening refuses any product+location that already has stock movements
-- (even on a different batch), while allowing multiple batches in the same first count (same document_id).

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
  v_existing_doc_clinic uuid;
  v_existing_doc_kind text;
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

  -- Check if stock_documents row already exists (multiple batches sharing one first count)
  select d.clinic_id, d.kind into v_existing_doc_clinic, v_existing_doc_kind
  from public.stock_documents d
  where d.id = v_doc_id;

  if found then
    if v_existing_doc_clinic <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;
    if v_existing_doc_kind <> 'opening' then
      raise exception 'invalid_content';
    end if;
  else
    insert into public.stock_documents (
      id, clinic_id, kind, doc_date, location, note, created_by, created_at, seq
    )
    values (
      v_doc_id, p_clinic_id, 'opening', v_doc_date, null, null,
      p_staff_id, coalesce(p_created_at, now()), p_seq
    );
  end if;

  v_resolved_batch_id := public._resolve_or_create_batch(
    p_clinic_id, v_product_id, v_batch_id, v_batch_number, v_expiry_date, false,
    null, null, null, p_staff_id, p_seq, p_created_at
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

    -- Refuse if ANY movement already exists for this product + location,
    -- unless it is part of this exact same first count document (different batch)
    if exists (
      select 1 from public.stock_movements sm
      where sm.clinic_id = p_clinic_id
        and sm.product_id = v_product_id
        and sm.location = v_location
        and not (
          sm.kind = 'opening'
          and sm.document_id = v_doc_id
          and sm.batch_id <> v_resolved_batch_id
        )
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
