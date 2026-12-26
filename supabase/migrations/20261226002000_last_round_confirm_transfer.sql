-- Last Round Item 8: op_stock_confirm_transfer reads authoritative sent quantities
-- from stock_movements of this document, refuses unknown or duplicate lines,
-- and treats missing lines as arrived in full.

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
  v_line_key text;
  v_seen_keys text[] := array[]::text[];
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

  -- Missing lines in p_payload->'lines' are treated as arrived in full (diff = 0).
  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    perform public._assert_json_keys(v_line, array[
      'product_id', 'batch_id', 'sent_quantity', 'arrived_quantity',
      'out_movement_id', 'in_movement_id'
    ]);

    v_product_id := (v_line->>'product_id')::uuid;
    v_batch_id := (v_line->>'batch_id')::uuid;
    v_arrived_qty := (v_line->>'arrived_quantity')::integer;
    v_out_mov_id := nullif(btrim(coalesce(v_line->>'out_movement_id', '')), '')::uuid;
    v_in_mov_id := nullif(btrim(coalesce(v_line->>'in_movement_id', '')), '')::uuid;

    if v_product_id is null or v_batch_id is null
       or v_arrived_qty is null or v_arrived_qty < 0
    then
      raise exception 'invalid_content';
    end if;

    -- Refuse duplicate (product_id, batch_id) lines.
    v_line_key := v_product_id::text || ':' || v_batch_id::text;
    if v_line_key = any(v_seen_keys) then
      raise exception 'invalid_content';
    end if;
    v_seen_keys := array_append(v_seen_keys, v_line_key);

    -- Authoritative sent quantity comes from this document's own movements (never the browser).
    select coalesce(sum(sm.quantity), 0)::integer
    into v_sent_qty
    from public.stock_movements sm
    where sm.clinic_id = p_clinic_id
      and sm.document_id = v_doc_id
      and sm.location = 'pharmacy'
      and sm.kind = 'transfer'
      and sm.product_id = v_product_id
      and sm.batch_id = v_batch_id;

    -- Refuse lines that were not part of this send-out.
    if not exists (
      select 1
      from public.stock_movements sm
      where sm.clinic_id = p_clinic_id
        and sm.document_id = v_doc_id
        and sm.location = 'pharmacy'
        and sm.kind = 'transfer'
        and sm.product_id = v_product_id
        and sm.batch_id = v_batch_id
    ) then
      raise exception 'invalid_content';
    end if;

    v_diff := v_arrived_qty - v_sent_qty;
    v_total_diff := v_total_diff + v_diff;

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
