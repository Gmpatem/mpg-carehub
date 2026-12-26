-- Next build Part E (#22): payment_requests, masked pull_changes, test-provider guards, M-00001 sequence, atomic completion

-- 1. Phone masking helper (e.g. "677123412" -> "6 77 .. .. 12")
create or replace function public._mask_phone_number(p_phone text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_digits text;
  v_len integer;
begin
  v_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_len := length(v_digits);
  if v_len <= 4 then
    return '.. ' || v_digits;
  end if;
  if v_len >= 9 then
    return substr(v_digits, v_len - 8, 1) || ' ' || substr(v_digits, v_len - 7, 2) || ' .. .. ' || substr(v_digits, v_len - 1, 2);
  end if;
  return substr(v_digits, 1, 2) || ' .. ' || substr(v_digits, v_len - 1, 2);
end;
$$;

-- 2. Clinics columns (only MPG scripts change payment_request_methods; clinic.save never touches it)
alter table public.clinics
  add column if not exists payment_request_methods text[] not null default '{}',
  add column if not exists next_mobile_money_number integer not null default 1;

-- 3. payment_requests table (server-written only; full phone never exposed by pull_changes)
create table if not exists public.payment_requests (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id),
  visit_id uuid not null references public.visits(id),
  method text not null,
  amount bigint not null check (amount > 0),
  phone text not null check (length(btrim(phone)) between 6 and 30),
  state text not null default 'waiting' check (state in ('waiting', 'paid', 'refused', 'no_answer', 'not_possible')),
  reason text check (reason is null or length(reason) <= 240),
  asked_by uuid not null references public.staff(id),
  device_id uuid not null references public.devices(id),
  asked_at timestamptz not null default now(),
  answered_at timestamptz,
  last_checked_at timestamptz,
  provider text not null,
  provider_ref text,
  payment_id uuid unique references public.payments(id),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index if not exists payment_requests_clinic_id_seq_idx
  on public.payment_requests (clinic_id, seq);
create index if not exists payment_requests_clinic_id_visit_idx
  on public.payment_requests (clinic_id, visit_id, asked_at desc);

alter table public.payment_requests enable row level security;
revoke all on public.payment_requests from anon, public, authenticated;

-- 4. Link payments to payment_requests (unique makes double payment impossible)
alter table public.payments
  add column if not exists payment_request_id uuid unique references public.payment_requests(id),
  add column if not exists provider text,
  add column if not exists provider_ref text;

-- 5. Database guard: test provider allowed ONLY in sample hospitals, and sample hospitals with test rows cannot flip to real
create or replace function public.enforce_test_provider_sample_only()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_sample boolean;
begin
  if new.provider = 'test' then
    select c.is_sample into v_is_sample from public.clinics c where c.id = new.clinic_id;
    if not coalesce(v_is_sample, false) then
      raise exception 'test_provider_not_allowed_in_real_hospital';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_test_provider_sample_only() from public, anon, authenticated;

drop trigger if exists payment_requests_test_guard on public.payment_requests;
create trigger payment_requests_test_guard
  before insert or update on public.payment_requests
  for each row execute function public.enforce_test_provider_sample_only();

drop trigger if exists payments_test_guard on public.payments;
create trigger payments_test_guard
  before insert or update on public.payments
  for each row execute function public.enforce_test_provider_sample_only();

create or replace function public.enforce_clinic_stays_sample_if_test_payments()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.is_sample = true and new.is_sample = false then
    if exists (select 1 from public.payment_requests where clinic_id = new.id and provider = 'test')
       or exists (select 1 from public.payments where clinic_id = new.id and provider = 'test')
    then
      raise exception 'cannot_convert_sample_clinic_with_test_payments';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_clinic_stays_sample_if_test_payments() from public, anon, authenticated;

drop trigger if exists clinics_sample_lock_with_test_payments on public.clinics;
create trigger clinics_sample_lock_with_test_payments
  before update on public.clinics
  for each row execute function public.enforce_clinic_stays_sample_if_test_payments();

-- 6. Atomic start_payment_request (called by mobile-money Edge Function via service role)
create or replace function public.start_payment_request(
  p_id uuid,
  p_clinic_id uuid,
  p_staff_id uuid,
  p_device_id uuid,
  p_visit_id uuid,
  p_method text,
  p_amount bigint,
  p_phone text,
  p_provider text,
  p_confirm_replace boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.payment_requests%rowtype;
  v_clinic public.clinics%rowtype;
  v_visit public.visits%rowtype;
  v_waiting public.payment_requests%rowtype;
  v_total bigint;
  v_paid bigint;
  v_balance bigint;
  v_new_seq bigint;
  v_row public.payment_requests%rowtype;
begin
  select * into v_existing from public.payment_requests where id = p_id;
  if found then
    if v_existing.clinic_id <> p_clinic_id then
      raise exception 'clinic_conflict';
    end if;
    return (to_jsonb(v_existing) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(v_existing.phone));
  end if;

  select * into v_clinic from public.clinics where id = p_clinic_id for update;
  if not found then
    raise exception 'clinic_not_found';
  end if;
  if not (p_method = any(v_clinic.payment_request_methods)) then
    raise exception 'invalid_payment_method';
  end if;
  if p_provider = 'test' and not v_clinic.is_sample then
    raise exception 'test_provider_not_allowed_in_real_hospital';
  end if;

  select * into v_visit from public.visits where id = p_visit_id and clinic_id = p_clinic_id;
  if not found then
    raise exception 'visit_not_found';
  end if;

  select * into v_waiting
  from public.payment_requests
  where clinic_id = p_clinic_id and visit_id = p_visit_id and state = 'waiting'
  order by asked_at desc
  limit 1;
  if found then
    if not p_confirm_replace or now() - v_waiting.asked_at < interval '10 minutes' then
      raise exception 'request_already_waiting';
    end if;
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_content';
  end if;

  -- Check balance unless admitted (deposits can exceed current bill).
  if v_visit.admitted_at is null or v_visit.discharged_at is not null then
    select coalesce(sum(bi.amount), 0) into v_total
    from public.bill_items bi
    where bi.clinic_id = p_clinic_id and bi.visit_id = p_visit_id and bi.cancelled_at is null and bi.amount is not null;
    select coalesce(sum(p.amount), 0) into v_paid
    from public.payments p
    where p.clinic_id = p_clinic_id and p.visit_id = p_visit_id;
    v_balance := v_total - v_paid;
    if p_amount > v_balance then
      raise exception 'amount_above_balance';
    end if;
  end if;

  v_new_seq := v_clinic.last_seq + 1;
  update public.clinics set last_seq = v_new_seq where id = p_clinic_id;

  insert into public.payment_requests (
    id, clinic_id, visit_id, method, amount, phone, state, asked_by, device_id,
    asked_at, last_checked_at, provider, created_by, created_at, seq
  )
  values (
    p_id, p_clinic_id, p_visit_id, p_method, p_amount, btrim(p_phone), 'waiting',
    p_staff_id, p_device_id, now(), now(), p_provider, p_staff_id, now(), v_new_seq
  )
  returning * into v_row;

  perform realtime.send(jsonb_build_object('seq', v_new_seq), 'clinic_change', 'clinic:' || p_clinic_id::text, true);
  return (to_jsonb(v_row) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(v_row.phone));
end;
$$;
revoke all on function public.start_payment_request(uuid, uuid, uuid, uuid, uuid, text, bigint, text, text, boolean) from public, anon, authenticated;

-- 7. Atomic complete_payment_request (called ONLY by mobile-money Edge Function via service role)
create or replace function public.complete_payment_request(
  p_request_id uuid,
  p_state text,
  p_reason text default null,
  p_provider_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.payment_requests%rowtype;
  v_clinic public.clinics%rowtype;
  v_visit public.visits%rowtype;
  v_new_seq bigint;
  v_payment_id uuid;
  v_receipt text;
  v_total bigint;
  v_paid bigint;
  v_now timestamptz := now();
begin
  select * into v_req from public.payment_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found';
  end if;

  if v_req.state <> 'waiting' then
    return (to_jsonb(v_req) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(v_req.phone));
  end if;

  if p_state not in ('paid', 'refused', 'no_answer', 'not_possible') then
    raise exception 'invalid_content';
  end if;

  select * into v_clinic from public.clinics where id = v_req.clinic_id for update;
  v_new_seq := v_clinic.last_seq + 1;

  if p_state = 'paid' then
    v_payment_id := gen_random_uuid();
    v_receipt := 'M-' || lpad(v_clinic.next_mobile_money_number::text, 5, '0');

    update public.clinics
    set last_seq = v_new_seq,
        next_mobile_money_number = v_clinic.next_mobile_money_number + 1
    where id = v_req.clinic_id;

    insert into public.payments (
      id, clinic_id, visit_id, receipt_number, kind, method, amount, reference,
      reason, taken_at, device_id, closing_id, corrects_payment_id,
      payment_request_id, provider, provider_ref,
      created_by, created_at, seq
    )
    values (
      v_payment_id, v_req.clinic_id, v_req.visit_id, v_receipt, 'payment',
      v_req.method, v_req.amount, p_provider_ref, null, v_now, v_req.device_id,
      null, null, v_req.id, v_req.provider, p_provider_ref,
      v_req.asked_by, v_now, v_new_seq
    );

    update public.payment_requests
    set state = 'paid',
        answered_at = v_now,
        last_checked_at = v_now,
        provider_ref = coalesce(p_provider_ref, provider_ref),
        payment_id = v_payment_id,
        seq = v_new_seq
    where id = v_req.id
    returning * into v_req;

    -- Flag overpaid if non-admitted bill balance drops below zero.
    select * into v_visit from public.visits where id = v_req.visit_id;
    if v_visit.admitted_at is null or v_visit.discharged_at is not null then
      select coalesce(sum(bi.amount), 0) into v_total
      from public.bill_items bi
      where bi.clinic_id = v_req.clinic_id and bi.visit_id = v_req.visit_id and bi.cancelled_at is null and bi.amount is not null;
      select coalesce(sum(p.amount), 0) into v_paid
      from public.payments p
      where p.clinic_id = v_req.clinic_id and p.visit_id = v_req.visit_id;
      if v_total - v_paid < 0 then
        insert into public.issues (
          clinic_id, kind, record_id, details, created_by, seq
        )
        values (
          v_req.clinic_id,
          'overpaid',
          v_req.visit_id,
          jsonb_build_object('visit_id', v_req.visit_id, 'payment_id', v_payment_id, 'balance', v_total - v_paid),
          v_req.asked_by,
          v_new_seq
        );
      end if;
    end if;
  else
    update public.clinics set last_seq = v_new_seq where id = v_req.clinic_id;
    update public.payment_requests
    set state = p_state,
        reason = p_reason,
        answered_at = v_now,
        last_checked_at = v_now,
        provider_ref = coalesce(p_provider_ref, provider_ref),
        seq = v_new_seq
    where id = v_req.id
    returning * into v_req;
  end if;

  perform realtime.send(jsonb_build_object('seq', v_new_seq), 'clinic_change', 'clinic:' || v_req.clinic_id::text, true);
  return (to_jsonb(v_req) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(v_req.phone));
end;
$$;
revoke all on function public.complete_payment_request(uuid, text, text, text) from public, anon, authenticated;

-- 8. Refuse payment.correct on provider-confirmed mobile money payments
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
  if v_orig.payment_request_id is not null then
    raise exception 'confirmed_payment_use_refund';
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

-- 9. Updated pull_changes sending masked phone and excluding payment_requests on store_phone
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
    (select 'payment_requests'::text, t.seq, (to_jsonb(t) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(t.phone)) from public.payment_requests t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq > p_since_seq order by t.seq asc limit v_fetch_limit)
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
    select 'payment_requests', t.seq, (to_jsonb(t) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(t.phone)) from public.payment_requests t where not v_is_store_phone and t.clinic_id = v_ctx.clinic_id and t.seq = v_cutoff_seq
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
