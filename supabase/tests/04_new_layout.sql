-- New Layout database tests (#9, #12, #13, #14, #15, #16)
begin;
select plan(12);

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

  perform public.op_cash_receive(
    v_clinic, v_treasurer_s, 1,
    jsonb_build_object('id', v_handover, 'closing_id', v_closing, 'amount_received', 5000, 'received_at', now()),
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
--     treasurer is refused with forbidden_role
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
      v_clinic, v_tr_s, 1,
      jsonb_build_object('id', gen_random_uuid(), 'closing_id', v_closing, 'amount_received', 5000, 'received_at', now()),
      now()
    );
  exception when others then
    if sqlerrm like '%forbidden_role%' then v_refused := true; else raise; end if;
  end;

  if not v_refused then
    raise exception 'expected treasurer to be refused when accountant is active';
  end if;
end;
$$;
select pass('treasurer is refused when setting is accountant and an accountant is active');

-- ---------------------------------------------------------------------------
-- #9: Only active accountant IS the closing cashier -> treasurer fallback works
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
    v_clinic, v_tr_s, 1,
    jsonb_build_object('id', v_handover, 'closing_id', v_closing, 'amount_received', 5000, 'received_at', now()),
    now()
  );

  if not exists (select 1 from public.cash_handovers where id = v_handover) then
    raise exception 'expected treasurer fallback when only accountant is the cashier';
  end if;
end;
$$;
select pass('treasurer can receive cash when only active accountant is the closing cashier');

-- ---------------------------------------------------------------------------
-- #12: Price lists — first price counts at once; changing existing price waits
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_acc_u uuid := gen_random_uuid();
  v_tr_u uuid := gen_random_uuid();
  v_acc_s uuid := gen_random_uuid();
  v_tr_s uuid := gen_random_uuid();
  v_svc uuid := gen_random_uuid();
  v_pl uuid := gen_random_uuid();
  v_price integer;
  v_status text;
  v_err text := '';
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_acc_u, 'authenticated', 'authenticated', 'pl-acc@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_tr_u, 'authenticated', 'authenticated', 'pl-tr@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, is_sample)
  values (v_clinic, 'nl-pl-test1', 'NL Price Clinic', 'NLP', true);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_acc_s, v_clinic, v_acc_u, 'Acc One', 'acc1', array['accountant'], true, false),
    (v_tr_s, v_clinic, v_tr_u, 'Tr One', 'tr1', array['treasurer'], true, false);

  -- Create service without price -> first price counts at once via op_service_save
  insert into public.services (id, clinic_id, name, category, price, active, created_by, seq)
  values (v_svc, v_clinic, 'Consultation', 'consultation', null, true, v_acc_s, 1);

  perform public.op_service_save(
    v_clinic, v_acc_s, 2,
    jsonb_build_object('id', v_svc, 'name', 'Consultation', 'category', 'consultation', 'price', 2000, 'active', true)
  );
  select price into v_price from public.services where id = v_svc;
  if v_price <> 2000 then raise exception 'first price should apply immediately, got %', v_price; end if;

  -- Changing existing price via op_service_save MUST NOT change price directly; creates waiting price_list
  perform public.op_service_save(
    v_clinic, v_acc_s, 3,
    jsonb_build_object('id', v_svc, 'name', 'Consultation', 'category', 'consultation', 'price', 3000, 'active', true)
  );
  select price into v_price from public.services where id = v_svc;
  if v_price <> 2000 then raise exception 'existing price must stay 2000 until confirmed, got %', v_price; end if;
  select id, status into v_pl, v_status from public.price_lists
  where clinic_id = v_clinic and note is distinct from 'First price' limit 1;
  if v_status is distinct from 'waiting' then raise exception 'expected waiting price list, got %', v_status; end if;

  -- Same person cannot confirm own list
  begin
    perform public.op_price_list_confirm(v_clinic, v_acc_s, 4, jsonb_build_object('id', v_pl), now());
  exception when others then v_err := sqlerrm; end;
  if v_err not like '%own_work_forbidden%' then raise exception 'expected own_work_forbidden, got %', v_err; end if;

  -- Second person confirms -> price becomes 3000
  perform public.op_price_list_confirm(v_clinic, v_tr_s, 5, jsonb_build_object('id', v_pl), now());
  select price into v_price from public.services where id = v_svc;
  if v_price <> 3000 then raise exception 'expected 3000 after confirm, got %', v_price; end if;

  -- Second answer to same list -> already_decided
  v_err := '';
  begin
    perform public.op_price_list_refuse(v_clinic, v_tr_s, 6, jsonb_build_object('id', v_pl, 'reason', 'Too late'), now());
  exception when others then v_err := sqlerrm; end;
  if v_err not like '%already_decided%' then raise exception 'expected already_decided, got %', v_err; end if;
end;
$$;
select pass('price list guards existing prices, blocks self-confirm, applies on confirm, and rejects second answer');

-- ---------------------------------------------------------------------------
-- #12: Let them count (refused before 3 days server clock, allowed after)
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_acc_u uuid := gen_random_uuid();
  v_tr_u uuid := gen_random_uuid();
  v_acc_s uuid := gen_random_uuid();
  v_tr_s uuid := gen_random_uuid();
  v_svc uuid := gen_random_uuid();
  v_pl uuid := gen_random_uuid();
  v_err text := '';
  v_status text;
  v_price integer;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_acc_u, 'authenticated', 'authenticated', 'ltc-acc@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_tr_u, 'authenticated', 'authenticated', 'ltc-tr@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, is_sample)
  values (v_clinic, 'nl-ltc-test', 'NL LTC Clinic', 'NLL', true);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_acc_s, v_clinic, v_acc_u, 'Acc LTC', 'acc', array['accountant'], true, false),
    (v_tr_s, v_clinic, v_tr_u, 'Tr LTC', 'tr', array['treasurer'], true, false);

  insert into public.services (id, clinic_id, name, category, price, active, created_by, seq)
  values (v_svc, v_clinic, 'Lab Test', 'lab', 1500, true, v_acc_s, 1);

  perform public.op_price_list_enter(
    v_clinic, v_acc_s, 2,
    jsonb_build_object(
      'id', v_pl, 'kind', 'prices', 'note', 'Meeting',
      'items', jsonb_build_array(jsonb_build_object('target_type', 'service', 'target_id', v_svc, 'new_price', 2500))
    ),
    now()
  );

  begin
    perform public.op_price_list_let_count(v_clinic, v_acc_s, 3, jsonb_build_object('id', v_pl), now());
  exception when others then v_err := sqlerrm; end;
  if v_err not like '%too_early%' then raise exception 'expected too_early before 3 days, got %', v_err; end if;

  update public.price_lists set server_entered_at = now() - interval '3 days 1 minute', entered_at = now() - interval '3 days 1 minute' where id = v_pl;
  perform public.op_price_list_let_count(v_clinic, v_acc_s, 4, jsonb_build_object('id', v_pl), now());

  select status into v_status from public.price_lists where id = v_pl;
  select price into v_price from public.services where id = v_svc;
  if v_status <> 'unconfirmed' or v_price <> 2500 then
    raise exception 'expected unconfirmed and price 2500, got % / %', v_status, v_price;
  end if;
end;
$$;
select pass('let_count enforces 3-day server clock and marks unconfirmed');

-- ---------------------------------------------------------------------------
-- #12: take_back and refuse reason rules
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_acc_u uuid := gen_random_uuid();
  v_tr_u uuid := gen_random_uuid();
  v_acc_s uuid := gen_random_uuid();
  v_tr_s uuid := gen_random_uuid();
  v_svc uuid := gen_random_uuid();
  v_pl uuid := gen_random_uuid();
  v_err text := '';
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_acc_u, 'authenticated', 'authenticated', 'tb-acc@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_tr_u, 'authenticated', 'authenticated', 'tb-tr@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());
  insert into public.clinics (id, code, name, short_name, is_sample)
  values (v_clinic, 'nl-tb-test', 'NL TB Clinic', 'NTB', true);
  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_acc_s, v_clinic, v_acc_u, 'Acc TB', 'acc', array['accountant'], true, false),
    (v_tr_s, v_clinic, v_tr_u, 'Tr TB', 'tr', array['treasurer'], true, false);
  insert into public.services (id, clinic_id, name, category, price, active, created_by, seq)
  values (v_svc, v_clinic, 'X-Ray', 'procedure', 5000, true, v_acc_s, 1);

  perform public.op_price_list_enter(
    v_clinic, v_acc_s, 2,
    jsonb_build_object('id', v_pl, 'kind', 'prices', 'items', jsonb_build_array(jsonb_build_object('target_type', 'service', 'target_id', v_svc, 'new_price', 6000))),
    now()
  );

  begin
    perform public.op_price_list_take_back(v_clinic, v_tr_s, 3, jsonb_build_object('id', v_pl), now());
  exception when others then v_err := sqlerrm; end;
  if v_err not like '%not_owner%' then raise exception 'expected not_owner, got %', v_err; end if;

  v_err := '';
  begin
    perform public.op_price_list_refuse(v_clinic, v_tr_s, 4, jsonb_build_object('id', v_pl, 'reason', ''), now());
  exception when others then v_err := sqlerrm; end;
  if v_err not like '%reason_required%' then raise exception 'expected reason_required, got %', v_err; end if;

  perform public.op_price_list_take_back(v_clinic, v_acc_s, 5, jsonb_build_object('id', v_pl), now());
end;
$$;
select pass('price list enforces not_owner on take_back and reason_required on refuse');

-- ---------------------------------------------------------------------------
-- #13: staff_requests only allows 4 simple roles; undo deactivates target
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_dir_u uuid := gen_random_uuid();
  v_acc_u uuid := gen_random_uuid();
  v_new_u uuid := gen_random_uuid();
  v_dir_s uuid := gen_random_uuid();
  v_acc_s uuid := gen_random_uuid();
  v_new_s uuid := gen_random_uuid();
  v_req uuid := gen_random_uuid();
  v_err text := '';
  v_active boolean;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_dir_u, 'authenticated', 'authenticated', 'sr-dir@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_acc_u, 'authenticated', 'authenticated', 'sr-acc@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_new_u, 'authenticated', 'authenticated', 'sr-new@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());
  insert into public.clinics (id, code, name, short_name, is_sample)
  values (v_clinic, 'nl-sr-test', 'NL SR Clinic', 'NSR', true);
  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_dir_s, v_clinic, v_dir_u, 'Dir', 'dir', array['admin'], true, false),
    (v_acc_s, v_clinic, v_acc_u, 'Acc', 'acc', array['accountant'], true, false),
    (v_new_s, v_clinic, v_new_u, 'Linda Kome', 'linda', array['cashier'], true, true);

  -- Office role refused
  begin
    perform public.op_staff_request_ask(
      v_clinic, v_acc_s, 1,
      jsonb_build_object('id', gen_random_uuid(), 'action', 'add', 'full_name', 'Bad Role', 'username', 'bad1', 'roles', jsonb_build_array('admin')),
      now()
    );
  exception when others then v_err := sqlerrm; end;
  if v_err not like '%simple_roles_only%' then raise exception 'expected simple_roles_only, got %', v_err; end if;

  -- Simulate approved_away request then Director undo
  insert into public.staff_requests (id, clinic_id, action, target_staff_id, full_name, username, roles, status, asked_by, asked_at, created_by, seq)
  values (v_req, v_clinic, 'add', v_new_s, 'Linda Kome', 'linda', array['cashier'], 'approved_away', v_acc_s, now(), v_acc_s, 2);

  perform public.op_staff_request_undo(v_clinic, v_dir_s, 3, jsonb_build_object('id', v_req, 'reason', 'Not hired'), now());
  select active into v_active from public.staff where id = v_new_s;
  if v_active then raise exception 'expected Linda to be deactivated after undo'; end if;
end;
$$;
select pass('staff_requests rejects office roles and undo deactivates the approved_away login');

-- ---------------------------------------------------------------------------
-- #14: op_clinic_save queues cash_handover_receiver changes when 2+ active office people exist
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_dir_u uuid := gen_random_uuid();
  v_acc_u uuid := gen_random_uuid();
  v_dir_s uuid := gen_random_uuid();
  v_acc_s uuid := gen_random_uuid();
  v_rcv text;
  v_pl uuid;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_dir_u, 'authenticated', 'authenticated', 'cr-dir@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_acc_u, 'authenticated', 'authenticated', 'cr-acc@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());
  insert into public.clinics (id, code, name, short_name, cash_handover_receiver, is_sample)
  values (v_clinic, 'nl-cr-test', 'NL CR Clinic', 'NCR', 'accountant', true);
  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_dir_s, v_clinic, v_dir_u, 'Dir', 'dir', array['admin'], true, false),
    (v_acc_s, v_clinic, v_acc_u, 'Acc', 'acc', array['accountant'], true, false);

  perform public.op_clinic_save(
    v_clinic, v_dir_s, 1,
    jsonb_build_object(
      'name', 'NL CR Clinic', 'short_name', 'NCR', 'main_colour', 'teal',
      'paper_width', '80', 'default_language', 'en',
      'unpaid_dispensing', 'warn', 'room_charge_rule', 'per_night',
      'expiry_warning_days', 90, 'cash_handover_enabled', true,
      'cash_handover_receiver', 'treasurer'
    )
  );
  select cash_handover_receiver into v_rcv from public.clinics where id = v_clinic;
  if v_rcv <> 'accountant' then raise exception 'expected receiver to stay accountant until confirmed, got %', v_rcv; end if;

  select id into v_pl from public.price_lists where clinic_id = v_clinic and kind = 'cash_receiver' and status = 'waiting' limit 1;
  if v_pl is null then raise exception 'expected waiting cash_receiver price list'; end if;

  perform public.op_price_list_confirm(v_clinic, v_acc_s, 2, jsonb_build_object('id', v_pl), now());
  select cash_handover_receiver into v_rcv from public.clinics where id = v_clinic;
  if v_rcv <> 'treasurer' then raise exception 'expected receiver to become treasurer after confirm, got %', v_rcv; end if;
end;
$$;
select pass('cash_handover_receiver changes wait for a second yes and apply when confirmed');

-- ---------------------------------------------------------------------------
-- #15: Nobody gets stuck — solo person (even with 2 roles) counts immediately as one_person
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_u1 uuid := gen_random_uuid();
  v_u2 uuid := gen_random_uuid();
  v_s1 uuid := gen_random_uuid();
  v_s2 uuid := gen_random_uuid();
  v_svc uuid := gen_random_uuid();
  v_pl uuid := gen_random_uuid();
  v_status text;
  v_price integer;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_u1, 'authenticated', 'authenticated', 'solo-1@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_u2, 'authenticated', 'authenticated', 'solo-2@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());
  insert into public.clinics (id, code, name, short_name, is_sample)
  values (v_clinic, 'nl-solo-test', 'NL Solo Clinic', 'NSL', true);
  -- s1 has 2 office roles (counts as 1 person); s2 never signed in (must_change_password = true -> not active)
  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_s1, v_clinic, v_u1, 'Solo Boss', 'boss', array['admin', 'accountant'], true, false),
    (v_s2, v_clinic, v_u2, 'Never Signed In', 'pending', array['treasurer'], true, true);

  if public._count_active_office_people(v_clinic) <> 1 then
    raise exception 'expected exactly 1 active office person';
  end if;

  insert into public.services (id, clinic_id, name, category, price, active, created_by, seq)
  values (v_svc, v_clinic, 'Dressing', 'procedure', 1000, true, v_s1, 1);

  perform public.op_price_list_enter(
    v_clinic, v_s1, 2,
    jsonb_build_object('id', v_pl, 'kind', 'prices', 'items', jsonb_build_array(jsonb_build_object('target_type', 'service', 'target_id', v_svc, 'new_price', 1500))),
    now()
  );
  select status into v_status from public.price_lists where id = v_pl;
  select price into v_price from public.services where id = v_svc;
  if v_status <> 'one_person' or v_price <> 1500 then
    raise exception 'expected one_person and 1500, got % / %', v_status, v_price;
  end if;
end;
$$;
select pass('solo active office person (counting people, not roles, ignoring never-signed-in) applies prices as one_person');

-- ---------------------------------------------------------------------------
-- #16: Cross-hospital isolation on price_lists and staff_requests
-- ---------------------------------------------------------------------------
do $$
declare
  v_c1 uuid := gen_random_uuid();
  v_c2 uuid := gen_random_uuid();
  v_u1 uuid := gen_random_uuid();
  v_u2 uuid := gen_random_uuid();
  v_s1 uuid := gen_random_uuid();
  v_s2 uuid := gen_random_uuid();
  v_svc uuid := gen_random_uuid();
  v_pl uuid := gen_random_uuid();
  v_err text := '';
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_u1, 'authenticated', 'authenticated', 'iso-1@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_u2, 'authenticated', 'authenticated', 'iso-2@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());
  insert into public.clinics (id, code, name, short_name, is_sample)
  values
    (v_c1, 'nl-iso-1', 'ISO 1', 'I1', true),
    (v_c2, 'nl-iso-2', 'ISO 2', 'I2', true);
  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_s1, v_c1, v_u1, 'Admin 1', 'a1', array['admin'], true, false),
    (v_s2, v_c2, v_u2, 'Admin 2', 'a2', array['admin'], true, false);
  insert into public.services (id, clinic_id, name, category, price, active, created_by, seq)
  values (v_svc, v_c1, 'Svc 1', 'lab', 1000, true, v_s1, 1);
  insert into public.price_lists (id, clinic_id, kind, status, items, entered_by, created_by, seq)
  values (v_pl, v_c1, 'prices', 'waiting', jsonb_build_array(jsonb_build_object('target_type', 'service', 'target_id', v_svc, 'new_price', 2000)), v_s1, v_s1, 2);

  begin
    perform public.op_price_list_confirm(v_c2, v_s2, 1, jsonb_build_object('id', v_pl), now());
  exception when others then v_err := sqlerrm; end;
  if v_err not like '%clinic_conflict%' then raise exception 'expected clinic_conflict, got %', v_err; end if;
end;
$$;
select pass('cross-hospital confirmation of price_lists is refused with clinic_conflict');

-- ---------------------------------------------------------------------------
-- #16: role_permissions check for new ops
-- ---------------------------------------------------------------------------
select is(
  (
    select array_agg(role_code::text order by role_code)
    from public.role_permissions
    where action = 'staff_request.approve'
  ),
  array['admin']::text[],
  'only admin holds staff_request.approve'
);

select * from finish();
rollback;
