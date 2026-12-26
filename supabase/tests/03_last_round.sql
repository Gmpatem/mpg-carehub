-- Last Round database tests (runs inside pnpm test:db via pgTAP)
begin;
select plan(8);

-- ---------------------------------------------------------------------------
-- Item 1a: Every table in public with a clinic_id column (except clinics itself,
-- which is deleted by id) is emptied by mpg_remove_sample_clinic.
-- ---------------------------------------------------------------------------
select is(
  (
    select array_agg(c.table_name::text order by c.table_name)
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public'
      and c.column_name = 'clinic_id'
      and c.table_name <> 'clinics'
      and t.table_type = 'BASE TABLE'
      and pg_get_functiondef('public.mpg_remove_sample_clinic(text)'::regprocedure)
          not like '%delete from public.' || c.table_name || ' where clinic_id =%'
  ),
  null::text[],
  'mpg_remove_sample_clinic deletes every table with a clinic_id column'
);

-- ---------------------------------------------------------------------------
-- Item 1b: Fill every clinic_id table with at least one row (including mutual
-- FK between payments and payment_requests, and all immutable tables),
-- remove the sample clinic, verify zero rows remain, and recreate cleanly.
-- ---------------------------------------------------------------------------
do $$
declare
  v_code text := 'lr-purge-test';
  v_clinic uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_staff uuid := gen_random_uuid();
  v_device uuid := gen_random_uuid();
  v_patient uuid := gen_random_uuid();
  v_service uuid := gen_random_uuid();
  v_room_service uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_unit uuid := gen_random_uuid();
  v_batch uuid := gen_random_uuid();
  v_visit uuid := gen_random_uuid();
  v_item uuid := gen_random_uuid();
  v_closing uuid := gen_random_uuid();
  v_payment uuid := gen_random_uuid();
  v_preq uuid := gen_random_uuid();
  v_doc uuid := gen_random_uuid();
  v_dispense uuid := gen_random_uuid();
  v_leftover int;
  v_tbl text;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_user, 'authenticated', 'authenticated', 'lr-purge@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, is_sample, payment_request_methods)
  values (v_clinic, v_code, 'LR Purge Clinic', 'LRP', true, array['mtn_momo', 'orange_money']);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values (v_staff, v_clinic, v_user, 'Admin Test', 'admin', array['admin', 'cashier', 'pharmacist', 'storekeeper'], true, false);

  insert into public.devices (id, clinic_id, device_number, label, department, device_kind, created_by)
  values (v_device, v_clinic, 1, 'C1', 'cashier', 'computer', v_staff);

  insert into public.patients (id, clinic_id, patient_number, full_name, sex, created_by)
  values (v_patient, v_clinic, 'P-0001', 'Test Patient', 'female', v_staff);

  insert into public.services (id, clinic_id, name, category, price, created_by)
  values
    (v_service, v_clinic, 'Consultation', 'consultation', 2000, v_staff),
    (v_room_service, v_clinic, 'Shared ward', 'room', 2000, v_staff);

  insert into public.products (id, clinic_id, name, category, smallest_unit_name, created_by)
  values (v_product, v_clinic, 'Paracetamol', 'medicine', 'tablet', v_staff);

  insert into public.product_units (id, clinic_id, product_id, name, size, selling_price, created_by)
  values (v_unit, v_clinic, v_product, 'box', 100, 4500, v_staff);

  insert into public.product_barcodes (id, clinic_id, product_id, unit_id, code, created_by)
  values (gen_random_uuid(), v_clinic, v_product, v_unit, '1234567890123', v_staff);

  insert into public.batches (id, clinic_id, product_id, batch_number, expiry_date, created_by)
  values (v_batch, v_clinic, v_product, 'B-1', current_date + 365, v_staff);

  insert into public.visits (id, clinic_id, visit_number, patient_id, opened_at, created_by)
  values (v_visit, v_clinic, 'V-0001', v_patient, now(), v_staff);

  insert into public.bed_stays (id, clinic_id, visit_id, room_service_id, bed_label, price_per_night, started_at, created_by)
  values (gen_random_uuid(), v_clinic, v_visit, v_room_service, 'Bed 1', 2000, now() - interval '1 day', v_staff);

  insert into public.bill_items (id, clinic_id, visit_id, kind, service_id, name, unit_name, quantity, unit_price, amount, created_by)
  values (v_item, v_clinic, v_visit, 'service', v_service, 'Consultation', 'each', 1, 2000, 2000, v_staff);

  insert into public.cash_closings (id, clinic_id, cashier_id, device_id, closed_at, expected_by_method, counted_cash, difference, created_by)
  values (v_closing, v_clinic, v_staff, v_device, now(), '{"cash":2000}'::jsonb, 2000, 0, v_staff);

  insert into public.cash_handovers (id, clinic_id, closing_id, amount_received, difference, received_by, received_at, created_by)
  values (gen_random_uuid(), v_clinic, v_closing, 2000, 0, v_staff, now(), v_staff);

  insert into public.payment_requests (id, clinic_id, visit_id, method, amount, phone, state, provider, asked_by, device_id, asked_at, created_by)
  values (v_preq, v_clinic, v_visit, 'mtn_momo', 2000, '67****123', 'paid', 'test', v_staff, v_device, now(), v_staff);

  insert into public.payments (id, clinic_id, visit_id, kind, method, amount, receipt_number, taken_at, device_id, closing_id, payment_request_id, provider, created_by)
  values (v_payment, v_clinic, v_visit, 'payment', 'mtn_momo', 2000, 'C1-00001', now(), v_device, v_closing, v_preq, 'test', v_staff);

  update public.payment_requests set payment_id = v_payment where id = v_preq;

  insert into public.stock_documents (id, clinic_id, kind, doc_date, created_by)
  values (v_doc, v_clinic, 'count', current_date, v_staff);

  insert into public.dispenses (id, clinic_id, visit_id, bill_item_id, quantity, kind, given_at, created_by)
  values (v_dispense, v_clinic, v_visit, v_item, 1, 'dispense', now(), v_staff);

  insert into public.stock_movements (id, clinic_id, document_id, dispense_id, product_id, batch_id, location, quantity, kind, created_by)
  values (gen_random_uuid(), v_clinic, v_doc, v_dispense, v_product, v_batch, 'store', 10, 'count', v_staff);

  insert into public.stock_levels (id, clinic_id, product_id, batch_id, location, quantity, created_by)
  values (gen_random_uuid(), v_clinic, v_product, v_batch, 'store', 10, v_staff);

  insert into public.stock_count_lines (id, clinic_id, document_id, product_id, batch_id, location, expected_quantity, first_counted_quantity, counted_quantity, created_by)
  values (gen_random_uuid(), v_clinic, v_doc, v_product, v_batch, 'store', 10, 10, 10, v_staff);

  insert into public.stock_checks (id, clinic_id, target_kind, target_id, verdict, checked_by, created_by)
  values (gen_random_uuid(), v_clinic, 'count', v_doc, 'ok', v_staff, v_staff);

  insert into public.stock_requests (id, clinic_id, asked_by, lines, status, created_by)
  values (gen_random_uuid(), v_clinic, v_staff, jsonb_build_array(jsonb_build_object('product_id', v_product, 'quantity', 5)), 'open', v_staff);

  insert into public.pharmacy_shifts (id, clinic_id, pharmacist_id, device_id, closed_at, created_by)
  values (gen_random_uuid(), v_clinic, v_staff, v_device, now(), v_staff);

  insert into public.issues (id, clinic_id, kind, record_id, details, created_by)
  values (gen_random_uuid(), v_clinic, 'overpaid', v_visit, '{}'::jsonb, v_staff);

  insert into public.ops (id, clinic_id, device_id, staff_id, type, content, device_time, status, result, seq)
  values (gen_random_uuid(), v_clinic, v_device, v_staff, 'patient.create', '{}'::jsonb, now(), 'ok', '{}'::jsonb, 1);

  insert into public.app_errors (id, clinic_id, hospital_code, device_number, screen, error_code, app_version, occurred_at)
  values (gen_random_uuid(), v_clinic, v_code, 1, 'test', 'test_error', '1.0', now());

  -- Purge sample clinic
  perform public.mpg_remove_sample_clinic(v_code);

  -- Assert clinic is completely gone
  if exists (select 1 from public.clinics where id = v_clinic) then
    raise exception 'clinic row remained after mpg_remove_sample_clinic';
  end if;

  for v_tbl in
    select c.table_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public'
      and c.column_name = 'clinic_id'
      and c.table_name <> 'clinics'
      and t.table_type = 'BASE TABLE'
  loop
    execute format('select count(*) from public.%I where clinic_id = $1', v_tbl)
      into v_leftover using v_clinic;
    if v_leftover <> 0 then
      raise exception 'table % still had % rows after purge', v_tbl, v_leftover;
    end if;
  end loop;

  -- Recreate with the exact same code cleanly
  insert into public.clinics (id, code, name, short_name, is_sample)
  values (gen_random_uuid(), v_code, 'LR Purge Clinic 2', 'LRP2', true);

  perform public.mpg_remove_sample_clinic(v_code);
  delete from auth.users where id = v_user;
end;
$$;

select pass('mpg_remove_sample_clinic removes all 26 clinic_id tables and allows recreating the same code');

-- Confirm non-sample clinics remain protected
do $$
declare
  v_code text := 'lr-real-protect';
  v_clinic uuid := gen_random_uuid();
begin
  insert into public.clinics (id, code, name, short_name, is_sample)
  values (v_clinic, v_code, 'Real Hospital', 'REAL', false);
  begin
    perform public.mpg_remove_sample_clinic(v_code);
    raise exception 'should have refused deleting non-sample clinic';
  exception when others then
    if sqlerrm not like '%cannot_delete_non_sample_clinic%' then
      raise;
    end if;
  end;
  delete from public.clinics where id = v_clinic;
end;
$$;

select pass('mpg_remove_sample_clinic still refuses non-sample clinics');

-- ---------------------------------------------------------------------------
-- Item 7: pull_changes for a store_phone device never returns patients even
-- when the caller spoofs p_device_kind = 'computer'.
-- ---------------------------------------------------------------------------
do $$
declare
  v_code text := 'lr-item7-phone';
  v_clinic uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_staff uuid := gen_random_uuid();
  v_phone uuid := gen_random_uuid();
  v_res jsonb;
  v_has_patients boolean;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_user, 'authenticated', 'authenticated', 'lr-item7@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, is_sample, last_seq)
  values (v_clinic, v_code, 'LR Item 7', 'LR7', true, 10);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values (v_staff, v_clinic, v_user, 'Store User', 'store1', array['storekeeper'], true, false);

  insert into public.devices (id, clinic_id, device_number, label, department, device_kind, created_by)
  values (v_phone, v_clinic, 1, 'Phone 1', 'store', 'store_phone', v_staff);

  insert into public.patients (id, clinic_id, patient_number, full_name, sex, created_by, seq)
  values (gen_random_uuid(), v_clinic, 'P-0001', 'Secret Patient', 'female', v_staff, 5);

  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  v_res := public.pull_changes(v_code, 0, 100, v_phone, 'computer');
  select exists (
    select 1 from jsonb_array_elements(v_res->'changes') ch
    where ch->>'table' in ('patients', 'visits', 'bill_items', 'payments', 'dispenses')
  ) into v_has_patients;

  if v_has_patients then
    raise exception 'store_phone received clinical rows when spoofing computer';
  end if;

  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$$;

select pass('Item 7: pull_changes blocks patients on store_phone even when p_device_kind is spoofed as computer');

-- ---------------------------------------------------------------------------
-- Item 8: op_stock_confirm_transfer refuses forged product lines, duplicate
-- lines, and ignores forged sent_quantity (uses authoritative stock_movements).
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_user_store uuid := gen_random_uuid();
  v_user_pharm uuid := gen_random_uuid();
  v_store uuid := gen_random_uuid();
  v_pharm uuid := gen_random_uuid();
  v_dev uuid := gen_random_uuid();
  v_prod_real uuid := gen_random_uuid();
  v_prod_fake uuid := gen_random_uuid();
  v_batch_real uuid := gen_random_uuid();
  v_batch_fake uuid := gen_random_uuid();
  v_doc uuid := gen_random_uuid();
  v_store_lvl integer;
  v_pharm_lvl integer;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_user_store, 'authenticated', 'authenticated', 'lr-i8-s@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_user_pharm, 'authenticated', 'authenticated', 'lr-i8-p@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, is_sample, last_seq)
  values (v_clinic, 'lr-item8', 'LR Item 8', 'LR8', true, 10);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_store, v_clinic, v_user_store, 'Store', 'store1', array['storekeeper'], true, false),
    (v_pharm, v_clinic, v_user_pharm, 'Pharm', 'pharm1', array['pharmacist'], true, false);

  insert into public.devices (id, clinic_id, device_number, label, department, device_kind, created_by)
  values (v_dev, v_clinic, 1, 'C1', 'pharmacy', 'computer', v_pharm);

  insert into public.products (id, clinic_id, name, category, smallest_unit_name, created_by)
  values
    (v_prod_real, v_clinic, 'Real Drug', 'medicine', 'tablet', v_store),
    (v_prod_fake, v_clinic, 'Fake Drug', 'medicine', 'tablet', v_store);

  insert into public.batches (id, clinic_id, product_id, batch_number, expiry_date, created_by)
  values
    (v_batch_real, v_clinic, v_prod_real, 'R-1', current_date + 365, v_store),
    (v_batch_fake, v_clinic, v_prod_fake, 'F-1', current_date + 365, v_store);

  insert into public.stock_documents (id, clinic_id, kind, location, doc_date, created_by)
  values (v_doc, v_clinic, 'transfer', 'pharmacy', current_date, v_store);

  insert into public.stock_movements (id, clinic_id, document_id, product_id, batch_id, location, quantity, kind, created_by)
  values
    (gen_random_uuid(), v_clinic, v_doc, v_prod_real, v_batch_real, 'store', -5, 'transfer', v_store),
    (gen_random_uuid(), v_clinic, v_doc, v_prod_real, v_batch_real, 'pharmacy', 5, 'transfer', v_store);

  insert into public.stock_levels (id, clinic_id, product_id, batch_id, location, quantity, created_by)
  values
    (gen_random_uuid(), v_clinic, v_prod_real, v_batch_real, 'store', 95, v_store),
    (gen_random_uuid(), v_clinic, v_prod_real, v_batch_real, 'pharmacy', 5, v_store);

  -- 1. Forged product not in transfer must be rejected
  begin
    perform public.op_stock_confirm_transfer(
      v_clinic, v_pharm, v_dev, 11,
      jsonb_build_object('document_id', v_doc, 'lines', jsonb_build_array(
        jsonb_build_object('product_id', v_prod_fake, 'batch_id', v_batch_fake, 'sent_quantity', 777, 'arrived_quantity', 777, 'out_movement_id', gen_random_uuid(), 'in_movement_id', gen_random_uuid())
      ))
    );
    raise exception 'should have refused forged transfer line';
  exception when others then
    if sqlerrm not like '%invalid_content%' then raise; end if;
  end;

  -- 2. Duplicate line must be rejected
  begin
    perform public.op_stock_confirm_transfer(
      v_clinic, v_pharm, v_dev, 12,
      jsonb_build_object('document_id', v_doc, 'lines', jsonb_build_array(
        jsonb_build_object('product_id', v_prod_real, 'batch_id', v_batch_real, 'sent_quantity', 5, 'arrived_quantity', 5, 'out_movement_id', gen_random_uuid(), 'in_movement_id', gen_random_uuid()),
        jsonb_build_object('product_id', v_prod_real, 'batch_id', v_batch_real, 'sent_quantity', 5, 'arrived_quantity', 5, 'out_movement_id', gen_random_uuid(), 'in_movement_id', gen_random_uuid())
      ))
    );
    raise exception 'should have refused duplicate transfer line';
  exception when others then
    if sqlerrm not like '%invalid_content%' then raise; end if;
  end;

  -- 3. Forged sent_quantity=1000 with arrived_quantity=5 uses real sent=5 (diff=0, no 995 shift!)
  perform public.op_stock_confirm_transfer(
    v_clinic, v_pharm, v_dev, 13,
    jsonb_build_object('document_id', v_doc, 'lines', jsonb_build_array(
      jsonb_build_object('product_id', v_prod_real, 'batch_id', v_batch_real, 'sent_quantity', 1000, 'arrived_quantity', 5, 'out_movement_id', gen_random_uuid(), 'in_movement_id', gen_random_uuid())
    ))
  );

  select quantity into v_store_lvl from public.stock_levels where clinic_id = v_clinic and product_id = v_prod_real and location = 'store';
  select quantity into v_pharm_lvl from public.stock_levels where clinic_id = v_clinic and product_id = v_prod_real and location = 'pharmacy';
  if v_store_lvl <> 95 or v_pharm_lvl <> 5 then
    raise exception 'forged sent_quantity moved stock unexpectedly: store=%, pharm=%', v_store_lvl, v_pharm_lvl;
  end if;
end;
$$;

select pass('Item 8: op_stock_confirm_transfer rejects forged/duplicate lines and ignores forged sent_quantity');

-- ---------------------------------------------------------------------------
-- Item 10: op_cash_receive enforces treasurer_only setting on the server.
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_u_cash uuid := gen_random_uuid();
  v_u_acct uuid := gen_random_uuid();
  v_u_tres uuid := gen_random_uuid();
  v_cash uuid := gen_random_uuid();
  v_acct uuid := gen_random_uuid();
  v_tres uuid := gen_random_uuid();
  v_dev uuid := gen_random_uuid();
  v_closing uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_u_cash, 'authenticated', 'authenticated', 'lr-i10-c@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_u_acct, 'authenticated', 'authenticated', 'lr-i10-a@test.local', '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_u_tres, 'authenticated', 'authenticated', 'lr-i10-t@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, is_sample, cash_handover_receiver, last_seq)
  values (v_clinic, 'lr-item10', 'LR Item 10', 'LR10', true, 'treasurer', 10);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values
    (v_cash, v_clinic, v_u_cash, 'Cashier', 'cash1', array['cashier'], true, false),
    (v_acct, v_clinic, v_u_acct, 'Accountant', 'acct1', array['accountant'], true, false),
    (v_tres, v_clinic, v_u_tres, 'Treasurer', 'tres1', array['treasurer'], true, false);

  insert into public.devices (id, clinic_id, device_number, label, department, device_kind, created_by)
  values (v_dev, v_clinic, 1, 'C1', 'cashier', 'computer', v_cash);

  insert into public.cash_closings (id, clinic_id, cashier_id, device_id, closed_at, expected_by_method, counted_cash, difference, created_by)
  values (v_closing, v_clinic, v_cash, v_dev, now(), '{"cash":5000}'::jsonb, 5000, 0, v_cash);

  -- Accountant refused when cash_handover_receiver = 'treasurer'
  begin
    perform public.op_cash_receive(
      v_clinic, v_acct, 11,
      jsonb_build_object('id', gen_random_uuid(), 'closing_id', v_closing, 'amount_received', 5000)
    );
    raise exception 'accountant should have been refused under treasurer setting';
  exception when others then
    if sqlerrm not like '%forbidden_role%' then raise; end if;
  end;

  -- Treasurer allowed
  perform public.op_cash_receive(
    v_clinic, v_tres, 12,
    jsonb_build_object('id', gen_random_uuid(), 'closing_id', v_closing, 'amount_received', 5000)
  );
end;
$$;

select pass('Item 10: op_cash_receive enforces cash_handover_receiver = treasurer (refuses accountant, allows treasurer)');

-- ---------------------------------------------------------------------------
-- Item 13b: op_stock_check refuses wrong target_kind for a stock document.
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_staff uuid := gen_random_uuid();
  v_doc uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_user, 'authenticated', 'authenticated', 'lr-i13@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, is_sample, last_seq)
  values (v_clinic, 'lr-item13', 'LR Item 13', 'LR13', true, 10);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values (v_staff, v_clinic, v_user, 'Accountant', 'acct1', array['accountant'], true, false);

  insert into public.stock_documents (id, clinic_id, kind, doc_date, created_by)
  values (v_doc, v_clinic, 'count', current_date, v_staff);

  begin
    perform public.op_stock_check(
      v_clinic, v_staff, 11,
      jsonb_build_object('id', gen_random_uuid(), 'target_kind', 'delivery', 'target_id', v_doc, 'verdict', 'ok')
    );
    raise exception 'should have refused mismatched target_kind';
  exception when others then
    if sqlerrm not like '%invalid_content%' then raise; end if;
  end;
end;
$$;

select pass('Item 13b: op_stock_check refuses mismatched target_kind');

-- ---------------------------------------------------------------------------
-- PR #11 Followup Item 3: When a mobile money payment arrives first and a
-- cash payment arrives second, the overpaid issue still carries
-- cause = 'phone_after_cash'.
-- ---------------------------------------------------------------------------
do $$
declare
  v_clinic uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_staff uuid := gen_random_uuid();
  v_dev uuid := gen_random_uuid();
  v_patient uuid := gen_random_uuid();
  v_svc uuid := gen_random_uuid();
  v_visit uuid := gen_random_uuid();
  v_preq uuid := gen_random_uuid();
  v_phone_pay uuid := gen_random_uuid();
  v_cash_pay uuid := gen_random_uuid();
  v_cause text;
begin
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_user, 'authenticated', 'authenticated', 'lr-overpaid-cause@test.local', '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.clinics (id, code, name, short_name, is_sample, payment_methods, payment_request_methods, last_seq)
  values (v_clinic, 'lr-overpaid-cause', 'LR Overpaid', 'LRO', true, array['cash', 'mtn_momo'], array['mtn_momo'], 10);

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
  values (v_staff, v_clinic, v_user, 'Cashier', 'cash1', array['cashier'], true, false);

  insert into public.devices (id, clinic_id, device_number, label, department, device_kind, created_by)
  values (v_dev, v_clinic, 1, 'C1', 'cashier', 'computer', v_staff);

  insert into public.patients (id, clinic_id, patient_number, full_name, sex, created_by)
  values (v_patient, v_clinic, 'P-0001', 'Overpaid Patient', 'female', v_staff);

  insert into public.services (id, clinic_id, name, category, price, created_by)
  values (v_svc, v_clinic, 'Consultation', 'consultation', 5000, v_staff);

  insert into public.visits (id, clinic_id, visit_number, patient_id, opened_at, created_by)
  values (v_visit, v_clinic, 'V-0001', v_patient, now(), v_staff);

  insert into public.bill_items (id, clinic_id, visit_id, kind, service_id, name, unit_name, quantity, unit_price, amount, created_by)
  values (gen_random_uuid(), v_clinic, v_visit, 'service', v_svc, 'Consultation', 'each', 1, 5000, 5000, v_staff);

  insert into public.payment_requests (id, clinic_id, visit_id, method, amount, phone, state, provider, asked_by, device_id, asked_at, created_by)
  values (v_preq, v_clinic, v_visit, 'mtn_momo', 5000, '67****123', 'paid', 'test', v_staff, v_dev, now(), v_staff);

  -- Phone payment arrives FIRST
  insert into public.payments (id, clinic_id, visit_id, kind, method, amount, receipt_number, taken_at, device_id, payment_request_id, provider, created_by)
  values (v_phone_pay, v_clinic, v_visit, 'payment', 'mtn_momo', 5000, 'M-00001', now(), v_dev, v_preq, 'test', v_staff);

  -- Cash payment arrives SECOND via op_payment_record
  perform public.op_payment_record(
    v_clinic, v_staff, v_dev, 11,
    jsonb_build_object(
      'id', v_cash_pay,
      'visit_id', v_visit,
      'receipt_number', 'C1-00001',
      'kind', 'payment',
      'method', 'cash',
      'amount', 5000,
      'reference', null,
      'taken_at', now()
    ),
    now()
  );

  select i.details->>'cause'
  into v_cause
  from public.issues i
  where i.clinic_id = v_clinic
    and i.kind = 'overpaid'
    and i.record_id in (v_phone_pay, v_cash_pay);

  if v_cause is distinct from 'phone_after_cash' then
    raise exception 'expected overpaid issue cause phone_after_cash, got %', coalesce(v_cause, '<null>');
  end if;
end;
$$;

select pass('PR #11 #3: phone payment first then cash payment second flags overpaid issue with cause = phone_after_cash');

select * from finish();
rollback;
