-- Last Round Item 10: enforce clinics.cash_handover_receiver ('accountant' | 'treasurer' | 'both') in op_cash_receive
-- Last Round Item 13b: verify target_kind matches actual document kind in op_stock_check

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

  -- Item 10: Enforce cash_handover_receiver setting on the server (Admin always allowed).
  select coalesce(c.cash_handover_receiver, 'both') into v_receiver_setting
  from public.clinics c where c.id = p_clinic_id;
  select coalesce(s.roles, array[]::text[]) into v_staff_roles
  from public.staff s where s.id = p_staff_id;
  if not ('admin' = any(v_staff_roles)) then
    if v_receiver_setting = 'treasurer'
       and not ('treasurer' = any(v_staff_roles))
    then
      raise exception 'forbidden_role';
    elsif v_receiver_setting = 'accountant'
       and not ('accountant' = any(v_staff_roles))
    then
      raise exception 'forbidden_role';
    elsif not ('treasurer' = any(v_staff_roles))
       and not ('accountant' = any(v_staff_roles))
    then
      raise exception 'forbidden_role';
    end if;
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
  v_doc_kind text;
  v_expected_doc_kind text;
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
    if not found then
      raise exception 'document_not_found';
    end if;
  else
    select d.clinic_id, d.created_by, d.kind into v_target_clinic, v_author_id, v_doc_kind
    from public.stock_documents d where d.id = v_target_id;
    if not found then
      raise exception 'document_not_found';
    end if;
    -- Item 13b: target_kind must match the document's real kind.
    v_expected_doc_kind := case v_kind
      when 'remove' then 'removed'
      else v_kind
    end;
    if v_doc_kind <> v_expected_doc_kind then
      raise exception 'invalid_content';
    end if;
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
