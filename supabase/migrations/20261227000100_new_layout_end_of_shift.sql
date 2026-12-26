-- New Layout #9: End of a shift
-- 1. New hospitals start with 'accountant' as cash handover receiver (existing saved rows unchanged).
-- 2. In op_cash_receive, if nobody active (excluding the closing's cashier) has the chosen role,
--    the other of 'accountant' and 'treasurer' may receive the cash.

alter table public.clinics
  alter column cash_handover_receiver set default 'accountant';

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
  v_remark text;
  v_received_at timestamptz;
  v_corrects_id uuid;
  v_closing public.cash_closings%rowtype;
  v_diff integer;
  v_first_handover public.cash_handovers%rowtype;
  v_receiver_setting text;
  v_staff_roles text[];
  v_has_active_accountant boolean := false;
  v_has_active_treasurer boolean := false;
begin
  perform public._assert_json_keys(p_payload, array[
    'id', 'closing_id', 'amount_received', 'reason', 'remark', 'received_at', 'corrects_handover_id'
  ]);

  v_id := (p_payload->>'id')::uuid;
  v_closing_id := (p_payload->>'closing_id')::uuid;
  v_amount := (p_payload->>'amount_received')::integer;
  v_reason := nullif(btrim(coalesce(p_payload->>'reason', '')), '');
  v_remark := nullif(btrim(coalesce(p_payload->>'remark', '')), '');
  v_received_at := coalesce((p_payload->>'received_at')::timestamptz, p_created_at, now());
  v_corrects_id := nullif(btrim(coalesce(p_payload->>'corrects_handover_id', '')), '')::uuid;

  if v_id is null or v_closing_id is null or v_amount is null or v_amount < 0
     or (v_reason is not null and length(v_reason) > 240)
     or (v_remark is not null and length(v_remark) > 300)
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

  -- Enforce cash_handover_receiver setting on the server (Admin always allowed).
  -- Fallback: if nobody active has the chosen role, the other of accountant/treasurer may receive.
  select coalesce(c.cash_handover_receiver, 'accountant') into v_receiver_setting
  from public.clinics c where c.id = p_clinic_id;
  select coalesce(s.roles, array[]::text[]) into v_staff_roles
  from public.staff s where s.id = p_staff_id;

  if not ('admin' = any(v_staff_roles)) then
    select exists (
      select 1 from public.staff s
      where s.clinic_id = p_clinic_id
        and s.active = true
        and s.id <> v_closing.cashier_id
        and 'accountant' = any(s.roles)
    ) into v_has_active_accountant;

    select exists (
      select 1 from public.staff s
      where s.clinic_id = p_clinic_id
        and s.active = true
        and s.id <> v_closing.cashier_id
        and 'treasurer' = any(s.roles)
    ) into v_has_active_treasurer;

    if v_receiver_setting = 'treasurer' then
      if not ('treasurer' = any(v_staff_roles))
         and not (not v_has_active_treasurer and 'accountant' = any(v_staff_roles))
      then
        raise exception 'forbidden_role';
      end if;
    elsif v_receiver_setting = 'accountant' then
      if not ('accountant' = any(v_staff_roles))
         and not (not v_has_active_accountant and 'treasurer' = any(v_staff_roles))
      then
        raise exception 'forbidden_role';
      end if;
    elsif not ('treasurer' = any(v_staff_roles))
          and not ('accountant' = any(v_staff_roles))
    then
      raise exception 'forbidden_role';
    end if;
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

  select * into v_first_handover
  from public.cash_handovers h
  where h.clinic_id = p_clinic_id
    and h.closing_id = v_closing_id
    and h.corrects_handover_id is null
  order by h.seq asc
  limit 1;

  insert into public.cash_handovers (
    id, clinic_id, closing_id, amount_received, difference, reason, remark,
    received_by, received_at, corrects_handover_id,
    created_by, created_at, seq
  )
  values (
    v_id, p_clinic_id, v_closing_id, v_amount, v_diff, v_reason, v_remark,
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
