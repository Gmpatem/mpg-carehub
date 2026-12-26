-- Last Round Item 2g & 2i: accept late 'paid' answers after no_answer/not_possible
-- (recording the payment once and flagging overpaid with a truthful cause),
-- and distinguish phone_after_cash from two computers on overpaid issues.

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
  v_old_state text;
  v_clinic public.clinics%rowtype;
  v_visit public.visits%rowtype;
  v_new_seq bigint;
  v_payment_id uuid;
  v_receipt text;
  v_total bigint;
  v_paid bigint;
  v_now timestamptz := now();
  v_cause text;
begin
  select * into v_req from public.payment_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found';
  end if;

  if p_state not in ('paid', 'refused', 'no_answer', 'not_possible') then
    raise exception 'invalid_content';
  end if;

  v_old_state := v_req.state;

  -- Already paid or already finalized with non-paid state: stay idempotent.
  if v_req.state = 'paid' or v_req.payment_id is not null then
    return (to_jsonb(v_req) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(v_req.phone));
  end if;

  -- Late 'paid' answer after 'no_answer' or 'not_possible' MUST still record the money once.
  if p_state = 'paid' then
    if v_req.state not in ('waiting', 'no_answer', 'not_possible', 'refused') then
      return (to_jsonb(v_req) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(v_req.phone));
    end if;
    if v_req.state = 'refused' then
      -- Never overwrite an explicit user refusal unless money truly moved.
      return (to_jsonb(v_req) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(v_req.phone));
    end if;
  else
    if v_req.state <> 'waiting' then
      return (to_jsonb(v_req) - 'phone') || jsonb_build_object('phone_masked', public._mask_phone_number(v_req.phone));
    end if;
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
        reason = null,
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
        v_cause := case
          when v_old_state in ('no_answer', 'not_possible') then 'phone_late_after_timeout'
          else 'phone_after_cash'
        end;
        insert into public.issues (
          clinic_id, kind, record_id, details, created_by, seq
        )
        values (
          v_req.clinic_id,
          'overpaid',
          v_req.visit_id,
          jsonb_build_object(
            'visit_id', v_req.visit_id,
            'payment_id', v_payment_id,
            'payment_request_id', v_req.id,
            'method', v_req.method,
            'balance', v_total - v_paid,
            'cause', v_cause,
            'previous_state', v_old_state
          ),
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
