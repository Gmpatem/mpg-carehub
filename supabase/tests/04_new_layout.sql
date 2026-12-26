-- New Layout database tests (runs inside pnpm test:db via pgTAP)
begin;
select plan(4);

-- ---------------------------------------------------------------------------
-- #9: New hospitals default to 'accountant' as cash_handover_receiver
-- ---------------------------------------------------------------------------
do $$
declare
  v_id uuid := gen_random_uuid();
  v_receiver text;
begin
  insert into public.clinics (id, code, name, short_name)
  values (v_id, 'nl-default-rcv', 'NL Default Receiver', 'NLD');
  select cash_handover_receiver into v_receiver from public.clinics where id = v_id;
  if v_receiver <> 'accountant' then
    raise exception 'expected default accountant, got %', v_receiver;
  end if;
  delete from public.clinics where id = v_id;
end;
$$;
select pass('new hospitals default to accountant for cash_handover_receiver');

-- ---------------------------------------------------------------------------
-- #9: op_cash_receive fallback when nobody active has the chosen role
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_cashier_u uuid := gen_random_uuid();
  v_treasurer_u uuid := gen_random_uuid();
  v_cashier_s uuid := gen_random_uuid();
  v_treasurer_s uuid := gen_random_uuid();
  v_dev uuid := gen_random_uuid();
  v_closing uuid := gen_random_uuid();
  v_handover uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_cashier_u, 'authenticated', 'authenticated', 'nl-cashier@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_treasurer_u, 'authenticated', 'authenticated', 'nl-treasurer@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, cash_handover_receiver, is_sample)
  values (v_clinic, 'nl-rcv-fb1', 'NL Fallback Clinic', 'NLF', 'accountant', true);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_cashier_s, v_clinic, v_cashier_u, 'Cashier One', 'cashier1', array['cashier'], true, false),
    (v_treasurer_s, v_clinic, v_treasurer_u, 'Treasurer One', 'treasurer1', array['treasurer'], true, false);

  insert into public.devices (id, clinic_id, device_number, label, department, device_kind, created_by)
  values (v_dev, v_clinic, 1, 'C1', 'cashier', 'computer', v_cashier_s);

  insert into public.cash_closings (id, clinic_id, cashier_id, device_id, closed_at, expected_by_method, counted_cash, difference, created_by)
  values (v_closing, v_clinic, v_cashier_s, v_dev, now(), '{"cash":5000}'::jsonb, 5000, 0, v_cashier_s);

  -- No active accountant: treasurer MUST be allowed even though setting says 'accountant'
  perform public.op_cash_receive(
    v_clinic,
    v_treasurer_s,
    1,
    jsonb_build_object(
      'id', v_handover,
      'closing_id', v_closing,
      'amount_received', 5000,
      'received_at', now()
    ),
    now()
  );

  if not exists (select 1 from public.cash_handovers where id = v_handover) then
    raise exception 'expected handover to be saved via treasurer fallback';
  end if;
end;
$$;
select pass('treasurer can receive cash when setting is accountant and no accountant is active');

-- ---------------------------------------------------------------------------
-- #9: When an active accountant exists and setting is 'accountant',
--     treasurer is still refused with forbidden_role
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_cashier_u uuid := gen_random_uuid();
  v_acc_u uuid := gen_random_uuid();
  v_tr_u uuid := gen_random_uuid();
  v_cashier_s uuid := gen_random_uuid();
  v_acc_s uuid := gen_random_uuid();
  v_tr_s uuid := gen_random_uuid();
  v_dev uuid := gen_random_uuid();
  v_closing uuid := gen_random_uuid();
  v_refused boolean := false;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_cashier_u, 'authenticated', 'authenticated', 'nl-cashier2@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_acc_u, 'authenticated', 'authenticated', 'nl-acc2@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_tr_u, 'authenticated', 'authenticated', 'nl-tr2@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, cash_handover_receiver, is_sample)
  values (v_clinic, 'nl-rcv-fb2', 'NL Strict Clinic', 'NLS', 'accountant', true);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_cashier_s, v_clinic, v_cashier_u, 'Cashier Two', 'cashier2', array['cashier'], true, false),
    (v_acc_s, v_clinic, v_acc_u, 'Accountant Two', 'acc2', array['accountant'], true, false),
    (v_tr_s, v_clinic, v_tr_u, 'Treasurer Two', 'tr2', array['treasurer'], true, false);

  insert into public.devices (id, clinic_id, device_number, label, department, device_kind, created_by)
  values (v_dev, v_clinic, 1, 'C1', 'cashier', 'computer', v_cashier_s);

  insert into public.cash_closings (id, clinic_id, cashier_id, device_id, closed_at, expected_by_method, counted_cash, difference, created_by)
  values (v_closing, v_clinic, v_cashier_s, v_dev, now(), '{"cash":5000}'::jsonb, 5000, 0, v_cashier_s);

  begin
    perform public.op_cash_receive(
      v_clinic,
      v_tr_s,
      1,
      jsonb_build_object(
        'id', gen_random_uuid(),
        'closing_id', v_closing,
        'amount_received', 5000,
        'received_at', now()
      ),
      now()
    );
  exception when others then
    if sqlerrm like '%forbidden_role%' then
      v_refused := true;
    else
      raise;
    end if;
  end;

  if not v_refused then
    raise exception 'expected treasurer to be refused when accountant is active';
  end if;
end;
$$;
select pass('treasurer is refused when setting is accountant and an accountant is active');

-- ---------------------------------------------------------------------------
-- #9: When the only active accountant IS the closing's cashier,
--     treasurer may receive as fallback
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_dual_u uuid := gen_random_uuid();
  v_tr_u uuid := gen_random_uuid();
  v_dual_s uuid := gen_random_uuid();
  v_tr_s uuid := gen_random_uuid();
  v_dev uuid := gen_random_uuid();
  v_closing uuid := gen_random_uuid();
  v_handover uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_dual_u, 'authenticated', 'authenticated', 'nl-dual@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_tr_u, 'authenticated', 'authenticated', 'nl-tr3@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, cash_handover_receiver, is_sample)
  values (v_clinic, 'nl-rcv-fb3', 'NL Dual Clinic', 'NLD', 'accountant', true);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_dual_s, v_clinic, v_dual_u, 'Dual Staff', 'dual1', array['accountant', 'cashier'], true, false),
    (v_tr_s, v_clinic, v_tr_u, 'Treasurer Three', 'tr3', array['treasurer'], true, false);

  insert into public.devices (id, clinic_id, device_number, label, department, device_kind, created_by)
  values (v_dev, v_clinic, 1, 'C1', 'cashier', 'computer', v_dual_s);

  insert into public.cash_closings (id, clinic_id, cashier_id, device_id, closed_at, expected_by_method, counted_cash, difference, created_by)
  values (v_closing, v_clinic, v_dual_s, v_dev, now(), '{"cash":5000}'::jsonb, 5000, 0, v_dual_s);

  perform public.op_cash_receive(
    v_clinic,
    v_tr_s,
    1,
    jsonb_build_object(
      'id', v_handover,
      'closing_id', v_closing,
      'amount_received', 5000,
      'received_at', now()
    ),
    now()
  );

  if not exists (select 1 from public.cash_handovers where id = v_handover) then
    raise exception 'expected treasurer fallback when only accountant is the cashier';
  end if;
end;
$$;
select pass('treasurer can receive cash when only active accountant is the closing cashier');

select * from finish();
rollback;
