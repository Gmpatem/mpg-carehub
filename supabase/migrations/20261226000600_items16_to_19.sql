-- Items 16-19:
-- 16: stock_requests table, stock.request, stock.close_request, optional request_id on stock.transfer
-- 17: stock.fix_delivery, fixes_document_id, sent_back_to_supplier reason
-- 18: product.add for Storekeeper (no price, never modifies existing product)
-- 19: accountant role, cash_handovers immutable table, cash.receive op, cash_confirmed_twice issue,
--     cash_handover_enabled & cash_handover_from on clinics

-- ---------------------------------------------------------------------------
-- 1. Item 16: stock_requests table
-- ---------------------------------------------------------------------------
create table if not exists public.stock_requests (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id),
  asked_by uuid not null references public.staff(id),
  asked_at timestamptz not null default now(),
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 100),
  note text check (note is null or length(btrim(note)) <= 500),
  status text not null check (status in ('open', 'sent', 'closed')),
  closed_by uuid references public.staff(id),
  closed_at timestamptz,
  reason text check (reason is null or length(btrim(reason)) <= 240),
  document_id uuid references public.stock_documents(id),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index if not exists stock_requests_clinic_id_seq_idx
  on public.stock_requests (clinic_id, seq);
create index if not exists stock_requests_clinic_id_status_idx
  on public.stock_requests (clinic_id, status, asked_at desc);

alter table public.stock_requests enable row level security;
revoke all on public.stock_requests from anon, authenticated;
grant select on public.stock_requests to authenticated;

drop policy if exists stock_requests_select_same_clinic on public.stock_requests;
create policy stock_requests_select_same_clinic
on public.stock_requests for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

-- ---------------------------------------------------------------------------
-- 2. Item 17: stock_documents & stock_movements extensions
-- ---------------------------------------------------------------------------
alter table public.stock_documents
  add column if not exists fixes_document_id uuid references public.stock_documents(id);

alter table public.stock_documents
  drop constraint if exists stock_documents_kind_check,
  add constraint stock_documents_kind_check check (
    kind in ('delivery', 'transfer', 'count', 'opening', 'given', 'removed', 'fix_delivery')
  );

alter table public.stock_documents
  drop constraint if exists stock_documents_reason_check,
  add constraint stock_documents_reason_check check (
    reason is null or reason in ('expired', 'damaged', 'lost', 'sent_back_to_supplier', 'other')
  );

alter table public.stock_movements
  drop constraint if exists stock_movements_reason_check,
  add constraint stock_movements_reason_check check (
    reason is null or reason in ('expired', 'damaged', 'lost', 'sent_back_to_supplier', 'other')
  );

alter table public.stock_movements
  drop constraint if exists stock_movements_kind_check,
  add constraint stock_movements_kind_check check (
    kind in ('delivery', 'transfer', 'dispense', 'return', 'count', 'opening', 'given', 'removed', 'fix_delivery')
  );

-- ---------------------------------------------------------------------------
-- 3. Item 19: clinics cash handover settings, accountant role, cash_handovers
-- ---------------------------------------------------------------------------
alter table public.clinics
  add column if not exists cash_handover_enabled boolean not null default true,
  add column if not exists cash_handover_from timestamptz not null default now();

alter table public.issues
  drop constraint if exists issues_kind_check,
  add constraint issues_kind_check check (
    kind in (
      'stock_below_zero',
      'dispensed_twice',
      'overpaid',
      'payment_changed_twice',
      'clock_wrong',
      'cash_confirmed_twice'
    )
  );

insert into public.roles (code, name, description)
values (
  'accountant',
  'Accountant',
  'Sees the reports and confirms the cash received.'
)
on conflict (code) do nothing;

insert into public.role_permissions (role_code, action)
values
  ('pharmacist', 'stock.request'),
  ('pharmacist', 'stock.close_request'),
  ('storekeeper', 'stock.close_request'),
  ('storekeeper', 'stock.fix_delivery'),
  ('storekeeper', 'product.add'),
  ('accountant', 'ops.read'),
  ('accountant', 'reports.view'),
  ('accountant', 'cash.receive'),
  ('accountant', 'device.register'),
  ('accountant', 'numbers.reserve'),
  ('admin', 'cash.receive')
on conflict do nothing;

create table if not exists public.cash_handovers (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id),
  closing_id uuid not null references public.cash_closings(id),
  amount_received integer not null check (amount_received >= 0),
  difference integer not null,
  reason text check (reason is null or length(btrim(reason)) <= 240),
  received_by uuid not null references public.staff(id),
  received_at timestamptz not null default now(),
  corrects_handover_id uuid references public.cash_handovers(id),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index if not exists cash_handovers_clinic_id_seq_idx
  on public.cash_handovers (clinic_id, seq);
create index if not exists cash_handovers_clinic_id_closing_idx
  on public.cash_handovers (clinic_id, closing_id, created_at desc);

create or replace function public.enforce_cash_handover_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('app.allow_clinic_purge', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception 'Cash handovers cannot be changed or deleted';
end;
$$;

revoke all on function public.enforce_cash_handover_immutability() from public, anon, authenticated;

drop trigger if exists cash_handovers_immutable_trg on public.cash_handovers;
create trigger cash_handovers_immutable_trg
before update or delete on public.cash_handovers
for each row execute function public.enforce_cash_handover_immutability();

alter table public.cash_handovers enable row level security;
revoke all on public.cash_handovers from anon, authenticated;
grant select on public.cash_handovers to authenticated;

drop policy if exists cash_handovers_select_same_clinic on public.cash_handovers;
create policy cash_handovers_select_same_clinic
on public.cash_handovers for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

-- ---------------------------------------------------------------------------
-- 4. Update mpg_remove_sample_clinic to clean up stock_requests & cash_handovers
-- ---------------------------------------------------------------------------
create or replace function public.mpg_remove_sample_clinic(p_clinic_code text)
returns void
language plpgsql
security definer
set search_path = ''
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

  delete from public.stock_requests where clinic_id = v_clinic_id;
  delete from public.cash_handovers where clinic_id = v_clinic_id;
  delete from public.stock_movements where clinic_id = v_clinic_id;
  delete from public.stock_levels where clinic_id = v_clinic_id;
  delete from public.dispenses where clinic_id = v_clinic_id;
  delete from public.stock_documents where clinic_id = v_clinic_id;
  delete from public.batches where clinic_id = v_clinic_id;
  delete from public.payments where clinic_id = v_clinic_id;
  delete from public.cash_closings where clinic_id = v_clinic_id;
  delete from public.bill_items where clinic_id = v_clinic_id;
  delete from public.bed_stays where clinic_id = v_clinic_id;
  delete from public.product_barcodes where clinic_id = v_clinic_id;
  delete from public.product_units where clinic_id = v_clinic_id;
  delete from public.products where clinic_id = v_clinic_id;
  delete from public.services where clinic_id = v_clinic_id;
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

-- ---------------------------------------------------------------------------
-- 5. Update op_clinic_save for cash_handover_enabled / cash_handover_from
-- ---------------------------------------------------------------------------
create or replace function public.op_clinic_save(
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
  v_logo text;
  v_prev_enabled boolean;
  v_next_enabled boolean;
  v_prev_from timestamptz;
begin
  perform public._assert_json_keys(p_payload, array[
    'name', 'short_name', 'logo', 'main_colour', 'phone', 'address',
    'receipt_footer', 'paper_width', 'default_language',
    'unpaid_dispensing', 'room_charge_rule', 'expiry_warning_days',
    'cash_handover_enabled'
  ]);

  if p_payload ? 'logo' and jsonb_typeof(p_payload->'logo') <> 'null' then
    v_logo := p_payload->>'logo';
    if v_logo !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' or length(v_logo) > 72000 then
      raise exception 'invalid_content';
    end if;
  else
    v_logo := null;
  end if;

  select cash_handover_enabled, cash_handover_from
  into v_prev_enabled, v_prev_from
  from public.clinics
  where id = p_clinic_id;

  v_next_enabled := case
    when p_payload ? 'cash_handover_enabled' then coalesce((p_payload->>'cash_handover_enabled')::boolean, v_prev_enabled)
    else v_prev_enabled
  end;

  update public.clinics
  set name = btrim(coalesce(p_payload->>'name', '')),
      short_name = btrim(coalesce(p_payload->>'short_name', '')),
      logo = case when p_payload ? 'logo' then v_logo else logo end,
      main_colour = btrim(coalesce(p_payload->>'main_colour', '')),
      phone = case when p_payload ? 'phone' then nullif(btrim(p_payload->>'phone'), '') else phone end,
      address = case when p_payload ? 'address' then nullif(btrim(p_payload->>'address'), '') else address end,
      receipt_footer = case when p_payload ? 'receipt_footer' then nullif(btrim(p_payload->>'receipt_footer'), '') else receipt_footer end,
      paper_width = btrim(coalesce(p_payload->>'paper_width', '')),
      default_language = btrim(coalesce(p_payload->>'default_language', '')),
      unpaid_dispensing = btrim(coalesce(p_payload->>'unpaid_dispensing', '')),
      room_charge_rule = btrim(coalesce(p_payload->>'room_charge_rule', '')),
      expiry_warning_days = (p_payload->>'expiry_warning_days')::integer,
      cash_handover_enabled = v_next_enabled,
      cash_handover_from = case
        when v_next_enabled and not v_prev_enabled then now()
        else v_prev_from
      end,
      seq = p_seq
  where id = p_clinic_id;
end;
$$;

revoke all on function public.op_clinic_save(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Item 16 ops: op_stock_request, op_stock_close_request, updated op_stock_transfer
-- ---------------------------------------------------------------------------
create or replace function public.op_stock_request(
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
  v_lines jsonb;
  v_note text;
  v_line jsonb;
  v_prod_id uuid;
  v_qty integer;
  v_prod_clinic uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'lines', 'note'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_lines := p_payload->'lines';
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');

  if v_id is null
     or v_lines is null
     or jsonb_typeof(v_lines) <> 'array'
     or jsonb_array_length(v_lines) < 1
     or jsonb_array_length(v_lines) > 100
     or (v_note is not null and length(v_note) > 500)
  then
    raise exception 'invalid_content';
  end if;

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    v_prod_id := (v_line->>'product_id')::uuid;
    v_qty := (v_line->>'quantity')::integer;
    if v_prod_id is null or v_qty is null or v_qty < 1 then
      raise exception 'invalid_content';
    end if;
    select p.clinic_id into v_prod_clinic from public.products p where p.id = v_prod_id;
    if not found then
      raise exception 'product_or_unit_not_found';
    end if;
    if v_prod_clinic <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;
  end loop;

  insert into public.stock_requests (
    id, clinic_id, asked_by, asked_at, lines, note, status,
    created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, p_staff_id, coalesce(p_created_at, now()),
    v_lines, v_note, 'open',
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );
end;
$$;

revoke all on function public.op_stock_request(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

create or replace function public.op_stock_close_request(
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
  v_req public.stock_requests%rowtype;
begin
  perform public._assert_json_keys(p_payload, array[
    'request_id', 'reason'
  ]);

  v_id := (p_payload->>'request_id')::uuid;
  v_reason := nullif(btrim(coalesce(p_payload->>'reason', '')), '');

  if v_id is null or v_reason is null or length(v_reason) > 240 then
    raise exception 'reason_required';
  end if;

  select * into v_req from public.stock_requests where id = v_id for update;
  if not found then
    raise exception 'request_not_found';
  end if;
  if v_req.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;

  if v_req.status = 'open' then
    update public.stock_requests
    set status = 'closed',
        closed_by = p_staff_id,
        closed_at = coalesce(p_created_at, now()),
        reason = v_reason,
        seq = p_seq
    where id = v_id;
  end if;
end;
$$;

revoke all on function public.op_stock_close_request(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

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

revoke all on function public.op_stock_transfer(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Item 17 ops: op_stock_remove (with sent_back_to_supplier) & op_stock_fix_delivery
-- ---------------------------------------------------------------------------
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
     or v_reason not in ('expired', 'damaged', 'lost', 'sent_back_to_supplier', 'other')
     or (v_note is not null and length(v_note) > 500)
     or (v_reason in ('other', 'sent_back_to_supplier') and v_note is null)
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

create or replace function public.op_stock_fix_delivery(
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
  v_fixes_doc_id uuid;
  v_doc_date date;
  v_note text;
  v_lines jsonb;
  v_line jsonb;
  v_orig_doc public.stock_documents%rowtype;
  v_mov_id uuid;
  v_product_id uuid;
  v_batch_id uuid;
  v_batch_number text;
  v_expiry_date date;
  v_expected_qty integer;
  v_right_qty integer;
  v_delta integer;
  v_unit_cost integer;
  v_cost_unit_name text;
  v_cost_unit_size integer;
  v_resolved_batch_id uuid;
  v_new_level integer;
  v_prod_clinic uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'document_id', 'fixes_document_id', 'doc_date', 'note', 'lines'
  ]);

  v_doc_id := (p_payload->>'document_id')::uuid;
  v_fixes_doc_id := (p_payload->>'fixes_document_id')::uuid;
  v_doc_date := (p_payload->>'doc_date')::date;
  v_note := nullif(btrim(coalesce(p_payload->>'note', '')), '');
  v_lines := p_payload->'lines';

  if v_doc_id is null or v_fixes_doc_id is null or v_doc_date is null
     or v_note is null or length(v_note) > 500
     or v_lines is null or jsonb_typeof(v_lines) <> 'array'
     or jsonb_array_length(v_lines) < 1 or jsonb_array_length(v_lines) > 100
  then
    raise exception 'invalid_content';
  end if;

  select * into v_orig_doc from public.stock_documents where id = v_fixes_doc_id;
  if not found then
    raise exception 'invalid_content';
  end if;
  if v_orig_doc.clinic_id <> p_clinic_id or v_orig_doc.kind <> 'delivery' then
    raise exception 'clinic_conflict';
  end if;

  insert into public.stock_documents (
    id, clinic_id, kind, doc_date, supplier, supplier_invoice, location, note,
    fixes_document_id, created_by, created_at, seq
  )
  values (
    v_doc_id, p_clinic_id, 'fix_delivery', v_doc_date,
    v_orig_doc.supplier, v_orig_doc.supplier_invoice, 'store', v_note,
    v_fixes_doc_id, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    v_mov_id := (v_line->>'movement_id')::uuid;
    v_product_id := (v_line->>'product_id')::uuid;
    v_batch_id := (v_line->>'batch_id')::uuid;
    v_batch_number := nullif(btrim(coalesce(v_line->>'batch_number', '')), '');
    v_expiry_date := nullif(btrim(coalesce(v_line->>'expiry_date', '')), '')::date;
    v_expected_qty := coalesce((v_line->>'expected_quantity')::integer, 0);
    v_right_qty := (v_line->>'right_quantity')::integer;
    v_unit_cost := (v_line->>'unit_cost')::integer;
    v_cost_unit_name := nullif(btrim(coalesce(v_line->>'cost_unit_name', '')), '');
    v_cost_unit_size := (v_line->>'cost_unit_size')::integer;

    if v_mov_id is null or v_product_id is null or v_batch_id is null
       or v_right_qty is null or v_right_qty < 0 or v_expected_qty < 0
    then
      raise exception 'invalid_content';
    end if;

    v_delta := v_right_qty - v_expected_qty;
    if v_delta = 0 then
      continue;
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
      document_id, unit_cost, cost_unit_name, cost_unit_size, note,
      created_by, created_at, seq
    )
    values (
      v_mov_id, p_clinic_id, v_product_id, v_resolved_batch_id, 'store', v_delta, 'fix_delivery',
      v_doc_id, v_unit_cost, v_cost_unit_name, v_cost_unit_size, v_note,
      p_staff_id, coalesce(p_created_at, now()), p_seq
    );

    v_new_level := public._adjust_stock_level(
      p_clinic_id, v_product_id, v_resolved_batch_id, 'store', v_delta, p_staff_id, p_seq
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

revoke all on function public.op_stock_fix_delivery(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Item 18 op: op_product_add (Storekeeper, no price, never edits existing)
-- ---------------------------------------------------------------------------
create or replace function public.op_product_add(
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
  v_name text;
  v_strength text;
  v_form text;
  v_category text;
  v_smallest_name text;
  v_smallest_unit_id uuid;
  v_pack_unit_id uuid;
  v_pack_name text;
  v_pack_size integer;
  v_barcode_id uuid;
  v_barcode_code text;
  v_barcode_unit_id uuid;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'name', 'strength', 'form', 'category',
    'smallest_unit_id', 'smallest_unit_name',
    'pack_unit_id', 'pack_name', 'pack_size',
    'barcode_id', 'barcode_code', 'barcode_unit_id'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_name := btrim(coalesce(p_payload->>'name', ''));
  v_strength := nullif(btrim(coalesce(p_payload->>'strength', '')), '');
  v_form := nullif(btrim(coalesce(p_payload->>'form', '')), '');
  v_category := coalesce(nullif(btrim(coalesce(p_payload->>'category', '')), ''), 'Medicine');
  v_smallest_unit_id := (p_payload->>'smallest_unit_id')::uuid;
  v_smallest_name := btrim(coalesce(p_payload->>'smallest_unit_name', ''));
  v_pack_unit_id := nullif(btrim(coalesce(p_payload->>'pack_unit_id', '')), '')::uuid;
  v_pack_name := nullif(btrim(coalesce(p_payload->>'pack_name', '')), '');
  v_pack_size := (p_payload->>'pack_size')::integer;
  v_barcode_id := nullif(btrim(coalesce(p_payload->>'barcode_id', '')), '')::uuid;
  v_barcode_code := nullif(btrim(coalesce(p_payload->>'barcode_code', '')), '');
  v_barcode_unit_id := nullif(btrim(coalesce(p_payload->>'barcode_unit_id', '')), '')::uuid;

  if v_id is null or v_smallest_unit_id is null
     or v_name = '' or length(v_name) > 200
     or v_smallest_name = '' or length(v_smallest_name) > 60
  then
    raise exception 'invalid_content';
  end if;

  if exists (select 1 from public.products p where p.id = v_id) then
    raise exception 'product_already_exists';
  end if;

  insert into public.products (
    id, clinic_id, name, strength, form, category,
    smallest_unit_name, low_stock_level, active,
    created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_name, v_strength, v_form, v_category,
    v_smallest_name, 0, true,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  insert into public.product_units (
    id, clinic_id, product_id, name, size, selling_price, active,
    created_by, created_at, seq
  )
  values (
    v_smallest_unit_id, p_clinic_id, v_id, v_smallest_name, 1, null, true,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  if v_pack_unit_id is not null and v_pack_name is not null and v_pack_size is not null and v_pack_size > 1 then
    insert into public.product_units (
      id, clinic_id, product_id, name, size, selling_price, active,
      created_by, created_at, seq
    )
    values (
      v_pack_unit_id, p_clinic_id, v_id, v_pack_name, v_pack_size, null, true,
      p_staff_id, coalesce(p_created_at, now()), p_seq
    );
  end if;

  if v_barcode_id is not null and v_barcode_code is not null then
    insert into public.product_barcodes (
      id, clinic_id, product_id, unit_id, code, active,
      created_by, created_at, seq
    )
    values (
      v_barcode_id, p_clinic_id, v_id,
      coalesce(v_barcode_unit_id, v_pack_unit_id, v_smallest_unit_id),
      v_barcode_code, true,
      p_staff_id, coalesce(p_created_at, now()), p_seq
    );
  end if;
end;
$$;

revoke all on function public.op_product_add(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. Item 19 op: op_cash_receive (Accountant, Admin)
-- ---------------------------------------------------------------------------
create or replace function public.op_cash_receive(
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
  v_closing_id uuid;
  v_amount integer;
  v_reason text;
  v_received_at timestamptz;
  v_corrects_id uuid;
  v_closing public.cash_closings%rowtype;
  v_diff integer;
  v_first_handover public.cash_handovers%rowtype;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'closing_id', 'amount_received', 'reason', 'received_at', 'corrects_handover_id'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_closing_id := (p_payload->>'closing_id')::uuid;
  v_amount := (p_payload->>'amount_received')::integer;
  v_reason := nullif(btrim(coalesce(p_payload->>'reason', '')), '');
  v_received_at := coalesce((p_payload->>'received_at')::timestamptz, p_created_at, now());
  v_corrects_id := nullif(btrim(coalesce(p_payload->>'corrects_handover_id', '')), '')::uuid;

  if v_id is null or v_closing_id is null or v_amount is null or v_amount < 0
     or (v_reason is not null and length(v_reason) > 240)
  then
    raise exception 'invalid_content';
  end if;

  select * into v_closing from public.cash_closings where id = v_closing_id;
  if not found then
    raise exception 'closing_not_found';
  end if;
  if v_closing.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;
  if v_closing.cashier_id = p_staff_id then
    raise exception 'own_closing_forbidden';
  end if;

  v_diff := v_amount - v_closing.counted_cash;
  if v_diff <> 0 and v_reason is null then
    raise exception 'reason_required';
  end if;

  if v_corrects_id is not null then
    if not exists (
      select 1 from public.cash_handovers h
      where h.id = v_corrects_id and h.clinic_id = p_clinic_id and h.closing_id = v_closing_id
    ) then
      raise exception 'invalid_content';
    end if;
    if v_reason is null then
      raise exception 'reason_required';
    end if;
  end if;

  -- Check if another non-correction confirmation already exists for this closing
  select * into v_first_handover
  from public.cash_handovers h
  where h.clinic_id = p_clinic_id
    and h.closing_id = v_closing_id
    and h.corrects_handover_id is null
  order by h.seq asc
  limit 1;

  insert into public.cash_handovers (
    id, clinic_id, closing_id, amount_received, difference, reason,
    received_by, received_at, corrects_handover_id,
    created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_closing_id, v_amount, v_diff, v_reason,
    p_staff_id, v_received_at, v_corrects_id,
    p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  if v_corrects_id is null and v_first_handover.id is not null then
    insert into public.issues (
      clinic_id, kind, record_id, details, created_by, seq
    )
    values (
      p_clinic_id,
      'cash_confirmed_twice',
      v_closing_id,
      jsonb_build_object(
        'closing_id', v_closing_id,
        'first_handover_id', v_first_handover.id,
        'first_received_by', v_first_handover.received_by,
        'first_amount', v_first_handover.amount_received,
        'second_handover_id', v_id,
        'second_received_by', p_staff_id,
        'second_amount', v_amount
      ),
      p_staff_id,
      p_seq
    );
  end if;
end;
$$;

revoke all on function public.op_cash_receive(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 10. Update _extract_op_touched_ids for new ops
-- ---------------------------------------------------------------------------
create or replace function public._extract_op_touched_ids(
  p_type text,
  p_payload jsonb
)
returns uuid[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ids uuid[] := '{}';
  v_key text;
  v_u uuid;
  v_elem jsonb;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return '{}';
  end if;

  foreach v_key in array array[
    'id', 'patient_id', 'target_patient_id', 'visit_id', 'bill_item_id',
    'payment_id', 'corrects_payment_id', 'correction_payment_id', 'new_payment_id',
    'document_id', 'fixes_document_id', 'request_id', 'closing_id', 'corrects_handover_id',
    'dispense_id', 'product_id', 'unit_id', 'service_id',
    'room_service_id', 'bed_stay_id', 'new_bed_stay_id', 'batch_id',
    'issue_id', 'refused_op_id', 'staff_id', 'target_staff_id'
  ]
  loop
    v_u := public._safe_uuid(p_payload->>v_key);
    if v_u is not null then
      v_ids := array_append(v_ids, v_u);
    end if;
  end loop;

  if jsonb_typeof(p_payload->'items') = 'array' then
    for v_elem in select value from jsonb_array_elements(p_payload->'items')
    loop
      if jsonb_typeof(v_elem) = 'object' then
        foreach v_key in array array['id', 'service_id', 'product_id', 'bill_item_id']
        loop
          v_u := public._safe_uuid(v_elem->>v_key);
          if v_u is not null then
            v_ids := array_append(v_ids, v_u);
          end if;
        end loop;
      end if;
    end loop;
  end if;

  if jsonb_typeof(p_payload->'lines') = 'array' then
    for v_elem in select value from jsonb_array_elements(p_payload->'lines')
    loop
      if jsonb_typeof(v_elem) = 'object' then
        foreach v_key in array array['id', 'product_id', 'batch_id', 'bill_item_id', 'dispense_id', 'movement_id']
        loop
          v_u := public._safe_uuid(v_elem->>v_key);
          if v_u is not null then
            v_ids := array_append(v_ids, v_u);
          end if;
        end loop;
      end if;
    end loop;
  end if;

  if jsonb_typeof(p_payload->'payment_ids') = 'array' then
    for v_elem in select value from jsonb_array_elements(p_payload->'payment_ids')
    loop
      if jsonb_typeof(v_elem) = 'string' then
        v_u := public._safe_uuid(v_elem #>> '{}');
        if v_u is not null then
          v_ids := array_append(v_ids, v_u);
        end if;
      end if;
    end loop;
  end if;

  if array_length(v_ids, 1) is null then
    return '{}';
  end if;

  return (
    select coalesce(array_agg(distinct x), '{}')
    from unnest(v_ids) as x
    where x is not null
  );
end;
$$;

revoke all on function public._extract_op_touched_ids(text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 11. Update push_ops with new ops & reason codes
-- ---------------------------------------------------------------------------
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

revoke all on function public.push_ops(text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.push_ops(text, jsonb, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Update pull_changes to include stock_requests and cash_handovers
-- ---------------------------------------------------------------------------
create or replace function public.pull_changes(
  p_hospital_code text,
  p_since_seq bigint default 0,
  p_limit integer default 1000,
  p_device_id uuid default null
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
    (select 'patients'::text, t.seq, to_jsonb(t) from public.patients t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'visits'::text, t.seq, to_jsonb(t) from public.visits t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'services'::text, t.seq, to_jsonb(t) from public.services t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'products'::text, t.seq, to_jsonb(t) from public.products t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'product_units'::text, t.seq, to_jsonb(t) from public.product_units t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'product_barcodes'::text, t.seq, to_jsonb(t) from public.product_barcodes t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'bed_stays'::text, t.seq, to_jsonb(t) from public.bed_stays t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'bill_items'::text, t.seq, to_jsonb(t) from public.bill_items t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'cash_closings'::text, t.seq, to_jsonb(t) from public.cash_closings t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'cash_handovers'::text, t.seq, to_jsonb(t) from public.cash_handovers t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'payments'::text, t.seq, to_jsonb(t) from public.payments t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'batches'::text, t.seq, to_jsonb(t) from public.batches t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_documents'::text, t.seq, to_jsonb(t) from public.stock_documents t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_requests'::text, t.seq, to_jsonb(t) from public.stock_requests t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'dispenses'::text, t.seq, to_jsonb(t) from public.dispenses t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_movements'::text, t.seq, to_jsonb(t) from public.stock_movements t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'stock_levels'::text, t.seq, to_jsonb(t) from public.stock_levels t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
    union all
    (select 'issues'::text, t.seq, to_jsonb(t) from public.issues t where t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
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
    select 'patients', t.seq, to_jsonb(t) from public.patients t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'visits', t.seq, to_jsonb(t) from public.visits t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'services', t.seq, to_jsonb(t) from public.services t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'products', t.seq, to_jsonb(t) from public.products t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'product_units', t.seq, to_jsonb(t) from public.product_units t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'product_barcodes', t.seq, to_jsonb(t) from public.product_barcodes t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'bed_stays', t.seq, to_jsonb(t) from public.bed_stays t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'bill_items', t.seq, to_jsonb(t) from public.bill_items t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'cash_closings', t.seq, to_jsonb(t) from public.cash_closings t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'cash_handovers', t.seq, to_jsonb(t) from public.cash_handovers t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'payments', t.seq, to_jsonb(t) from public.payments t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'batches', t.seq, to_jsonb(t) from public.batches t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_documents', t.seq, to_jsonb(t) from public.stock_documents t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_requests', t.seq, to_jsonb(t) from public.stock_requests t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'dispenses', t.seq, to_jsonb(t) from public.dispenses t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_movements', t.seq, to_jsonb(t) from public.stock_movements t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'stock_levels', t.seq, to_jsonb(t) from public.stock_levels t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
    union all
    select 'issues', t.seq, to_jsonb(t) from public.issues t where t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq;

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

revoke all on function public.pull_changes(text, bigint, integer, uuid) from public, anon;
grant execute on function public.pull_changes(text, bigint, integer, uuid) to authenticated;
