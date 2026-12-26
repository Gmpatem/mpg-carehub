-- Last Round PR #11 followup Item 3:
-- When a cash/manual payment pushes a non-admitted bill below zero AND that bill
-- already has a mobile money payment (provider or payment_request_id), flag the
-- overpaid issue with cause = 'phone_after_cash' so Issues never falsely says
-- "Two computers took payments for the same bill".

create or replace function public.op_payment_record(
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
  v_id uuid;
  v_visit_id uuid;
  v_receipt_number text;
  v_kind text;
  v_method text;
  v_amount bigint;
  v_reference text;
  v_taken_at timestamptz;
  v_clinic public.clinics%rowtype;
  v_visit public.visits%rowtype;
  v_total bigint;
  v_paid bigint;
  v_balance bigint;
  v_has_mobile_money boolean := false;
  v_details jsonb;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'visit_id', 'receipt_number', 'kind', 'method',
    'amount', 'reference', 'taken_at'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_receipt_number := nullif(btrim(coalesce(p_payload->>'receipt_number', '')), '');
  v_kind := p_payload->>'kind';
  v_method := p_payload->>'method';
  v_amount := (p_payload->>'amount')::bigint;
  v_reference := nullif(btrim(coalesce(p_payload->>'reference', '')), '');
  v_taken_at := coalesce((p_payload->>'taken_at')::timestamptz, p_created_at, now());

  if v_id is null or v_visit_id is null or v_receipt_number is null
     or v_kind not in ('payment', 'deposit')
     or v_method is null or v_amount is null or v_amount <= 0 or v_amount > 100000000
     or (v_reference is not null and length(v_reference) > 120)
  then
    raise exception 'invalid_content';
  end if;

  select * into v_clinic
  from public.clinics c
  where c.id = p_clinic_id;

  if not (v_method = any(v_clinic.payment_methods)) then
    raise exception 'invalid_payment_method';
  end if;

  select * into v_visit
  from public.visits v
  where v.id = v_visit_id;

  if not found then
    raise exception 'visit_not_found';
  end if;
  if v_visit.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;

  if exists (
    select 1 from public.payments p where p.id = v_id and p.clinic_id <> p_clinic_id
  ) then
    raise exception 'clinic_conflict';
  end if;

  insert into public.payments (
    id, clinic_id, visit_id, receipt_number, kind, method,
    amount, reference, corrects_payment_id, reason,
    taken_at, device_id, closing_id, created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_visit_id, v_receipt_number, v_kind, v_method,
    v_amount::integer, v_reference, null, null,
    v_taken_at, p_device_id, null, p_staff_id, coalesce(p_created_at, now()), p_seq
  );

  -- Overpaid check when patient is not currently admitted
  if v_visit.admitted_at is null or v_visit.discharged_at is not null then
    select coalesce(sum(bi.amount), 0)::bigint into v_total
    from public.bill_items bi
    where bi.clinic_id = p_clinic_id
      and bi.visit_id = v_visit_id
      and bi.cancelled_at is null
      and bi.amount is not null;

    select coalesce(sum(p.amount), 0)::bigint into v_paid
    from public.payments p
    where p.clinic_id = p_clinic_id
      and p.visit_id = v_visit_id;

    v_balance := v_total - v_paid;
    if v_balance < 0 then
      select exists (
        select 1 from public.payments p
        where p.clinic_id = p_clinic_id
          and p.visit_id = v_visit_id
          and (p.provider is not null or p.payment_request_id is not null)
      ) into v_has_mobile_money;

      v_details := jsonb_build_object(
        'visit_id', v_visit_id,
        'receipt_number', v_receipt_number,
        'amount', v_amount,
        'balance', v_balance
      );
      if v_has_mobile_money then
        v_details := v_details || jsonb_build_object('cause', 'phone_after_cash');
      end if;

      insert into public.issues (
        clinic_id, kind, record_id, details, created_by, seq
      )
      values (
        p_clinic_id,
        'overpaid',
        v_id,
        v_details,
        p_staff_id,
        p_seq
      );
    end if;
  end if;
end;
$$;

revoke all on function public.op_payment_record(uuid, uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;
