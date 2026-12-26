begin;
select plan(17);

-- Helper: create two isolated hospitals with auth users + staff
do $$
declare
  v_ca uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_cb uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
  v_ua_admin uuid := 'aaaaaaaa-0000-4000-8000-000000000001';
  v_ua_cashier uuid := 'aaaaaaaa-0000-4000-8000-000000000002';
  v_ub_admin uuid := 'bbbbbbbb-0000-4000-8000-000000000001';
  v_sa_admin uuid := 'aaaaaaaa-1111-4111-8111-000000000001';
  v_sa_cashier uuid := 'aaaaaaaa-1111-4111-8111-000000000002';
  v_sb_admin uuid := 'bbbbbbbb-1111-4111-8111-000000000001';
  v_pat_b uuid := 'bbbbbbbb-2222-4222-8222-000000000001';
  v_svc_b uuid := 'bbbbbbbb-3333-4333-8333-000000000001';
  v_prod_b uuid := 'bbbbbbbb-4444-4444-8444-000000000001';
  v_unit_b uuid := 'bbbbbbbb-5555-4555-8555-000000000001';
  v_bc_b uuid := 'bbbbbbbb-6666-4666-8666-000000000001';
  v_visit_b uuid := 'bbbbbbbb-7777-4777-8777-000000000001';
  v_item_b uuid := 'bbbbbbbb-8888-4888-8888-000000000001';
  v_dev_b uuid := 'bbbbbbbb-9999-4999-8999-000000000001';
  v_pay_b uuid := 'bbbbbbbb-aaaa-4aaa-8aaa-000000000001';
  v_close_b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
  v_bed_b uuid := 'bbbbbbbb-cccc-4ccc-8ccc-000000000001';
  v_batch_b uuid := 'bbbbbbbb-dddd-4ddd-8ddd-000000000001';
  v_doc_b uuid := 'bbbbbbbb-eeee-4eee-8eee-000000000001';
  v_disp_b uuid := 'bbbbbbbb-ffff-4fff-8fff-000000000001';
begin
  insert into auth.users (id, email) values
    (v_ua_admin, 'admin.pgtap-a@test.local'),
    (v_ua_cashier, 'cashier.pgtap-a@test.local'),
    (v_ub_admin, 'admin.pgtap-b@test.local');

  insert into public.clinics (id, code, name, short_name) values
    (v_ca, 'pgtap-a', 'Hospital A', 'Hosp A'),
    (v_cb, 'pgtap-b', 'Hospital B', 'Hosp B');

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password, seq) values
    (v_sa_admin, v_ca, v_ua_admin, 'Admin A', 'admina', array['admin'], true, false, 1),
    (v_sa_cashier, v_ca, v_ua_cashier, 'Cashier A', 'cashiera', array['cashier'], true, false, 2),
    (v_sb_admin, v_cb, v_ub_admin, 'Admin B', 'adminb', array['admin'], true, false, 1);

  insert into public.devices (id, clinic_id, device_number, label, department, created_by, seq) values
    (v_dev_b, v_cb, 1, 'Cashier B1', 'cashier', v_sb_admin, 2);

  insert into public.patients (id, clinic_id, patient_number, full_name, sex, created_by, seq) values
    (v_pat_b, v_cb, 'P-B001', 'Patient B', 'female', v_sb_admin, 2);

  insert into public.services (id, clinic_id, name, category, price, created_by, seq) values
    (v_svc_b, v_cb, 'Room B', 'room', 4000, v_sb_admin, 2);

  insert into public.products (id, clinic_id, name, category, smallest_unit_name, created_by, seq) values
    (v_prod_b, v_cb, 'Drug B', 'Medicine', 'tablet', v_sb_admin, 2);

  insert into public.product_units (id, clinic_id, product_id, name, size, selling_price, created_by, seq) values
    (v_unit_b, v_cb, v_prod_b, 'box', 10, 500, v_sb_admin, 2);

  insert into public.product_barcodes (id, clinic_id, product_id, unit_id, code, created_by, seq) values
    (v_bc_b, v_cb, v_prod_b, v_unit_b, '999000111222', v_sb_admin, 2);

  insert into public.visits (id, clinic_id, patient_id, visit_number, opened_at, created_by, seq) values
    (v_visit_b, v_cb, v_pat_b, 'V-B001', now(), v_sb_admin, 2);

  insert into public.bed_stays (id, clinic_id, visit_id, room_service_id, bed_label, price_per_night, started_at, created_by, seq) values
    (v_bed_b, v_cb, v_visit_b, v_svc_b, 'B-1', 4000, now(), v_sb_admin, 2);

  insert into public.bill_items (id, clinic_id, visit_id, kind, service_id, name, unit_name, quantity, unit_price, amount, created_by, seq) values
    (v_item_b, v_cb, v_visit_b, 'service', v_svc_b, 'Room B', 'night', 1, 4000, 4000, v_sb_admin, 2);

  insert into public.cash_closings (id, clinic_id, cashier_id, device_id, closed_at, counted_cash, difference, created_by, seq) values
    (v_close_b, v_cb, v_sb_admin, v_dev_b, now(), 4000, 0, v_sb_admin, 2);

  insert into public.cash_handovers (id, clinic_id, closing_id, amount_received, difference, received_by, created_by, seq) values
    ('bbbbbbbb-0303-4303-8303-000000000001', v_cb, v_close_b, 4000, 0, v_sb_admin, v_sb_admin, 2);

  insert into public.pharmacy_shifts (id, clinic_id, pharmacist_id, device_id, closed_at, note, created_by, seq) values
    ('bbbbbbbb-0505-4505-8505-000000000001', v_cb, v_sb_admin, v_dev_b, now(), 'pgtap', v_sb_admin, 2);

  insert into public.stock_requests (id, clinic_id, asked_by, lines, status, created_by, seq) values
    ('bbbbbbbb-0404-4404-8404-000000000001', v_cb, v_sb_admin, jsonb_build_array(jsonb_build_object('product_id', v_prod_b, 'quantity', 5)), 'open', v_sb_admin, 2);

  insert into public.payment_requests (id, clinic_id, visit_id, method, amount, phone, state, asked_by, device_id, provider, created_by, seq) values
    ('bbbbbbbb-0606-4606-8606-000000000001', v_cb, v_visit_b, 'mtn_momo', 4000, '677000111', 'waiting', v_sb_admin, v_dev_b, 'mtn', v_sb_admin, 2);

  insert into public.payments (id, clinic_id, visit_id, receipt_number, kind, method, amount, taken_at, device_id, closing_id, created_by, seq) values
    (v_pay_b, v_cb, v_visit_b, 'C1-B001', 'payment', 'cash', 4000, now(), v_dev_b, v_close_b, v_sb_admin, 2);

  insert into public.batches (id, clinic_id, product_id, batch_number, expiry_date, created_by, seq) values
    (v_batch_b, v_cb, v_prod_b, 'LOT-B1', current_date + 365, v_sb_admin, 2);

  insert into public.stock_documents (id, clinic_id, kind, doc_date, location, created_by, seq) values
    (v_doc_b, v_cb, 'opening', current_date, 'store', v_sb_admin, 2);

  insert into public.stock_count_lines (id, clinic_id, document_id, product_id, batch_id, location, expected_quantity, first_counted_quantity, counted_quantity, created_by, seq) values
    ('bbbbbbbb-0707-4707-8707-000000000001', v_cb, v_doc_b, v_prod_b, v_batch_b, 'store', 20, 20, 20, v_sb_admin, 2);

  insert into public.stock_checks (id, clinic_id, target_kind, target_id, verdict, checked_by, created_by, seq) values
    ('bbbbbbbb-0808-4808-8808-000000000001', v_cb, 'delivery', v_doc_b, 'ok', v_sb_admin, v_sb_admin, 2);

  insert into public.dispenses (id, clinic_id, visit_id, bill_item_id, quantity, kind, given_at, created_by, seq) values
    (v_disp_b, v_cb, v_visit_b, v_item_b, 1, 'dispense', now(), v_sb_admin, 2);

  insert into public.stock_movements (id, clinic_id, product_id, batch_id, location, quantity, kind, document_id, created_by, seq) values
    ('bbbbbbbb-0101-4101-8101-000000000001', v_cb, v_prod_b, v_batch_b, 'store', 20, 'opening', v_doc_b, v_sb_admin, 2);

  insert into public.stock_levels (clinic_id, product_id, batch_id, location, quantity, created_by, seq) values
    (v_cb, v_prod_b, v_batch_b, 'store', 20, v_sb_admin, 2);

  insert into public.ops (id, clinic_id, type, content, staff_id, device_time, seq, status, result) values
    ('bbbbbbbb-0202-4202-8202-000000000001', v_cb, 'patient.create', '{}'::jsonb, v_sb_admin, now(), 2, 'ok', '{}'::jsonb);

  insert into public.issues (clinic_id, kind, record_id, details, created_by, seq) values
    (v_cb, 'clock_wrong', v_pat_b, '{}'::jsonb, v_sb_admin, 2);

  insert into public.app_errors (clinic_id, hospital_code, screen, error_code, app_version, occurred_at) values
    (v_cb, 'pgtap-b', 'cashier', 'ERR_TEST', '0.1.0', now());

  insert into public.price_lists (id, clinic_id, kind, status, items, entered_by, created_by, seq) values
    ('bbbbbbbb-0303-4303-8303-000000000001', v_cb, 'prices', 'waiting', '[]'::jsonb, v_sb_admin, v_sb_admin, 2);

  insert into public.staff_requests (id, clinic_id, action, full_name, username, roles, status, asked_by, created_by, seq) values
    ('bbbbbbbb-0404-4404-8404-000000000001', v_cb, 'add', 'Hospital B Candidate', 'hbcand', array['cashier'], 'waiting', v_sb_admin, v_sb_admin, 2);
end $$;

-- 1. Every table in public must have RLS enabled
select is(
  (select count(*) from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  0::bigint,
  'Every table in public has RLS enabled'
);

-- 2. Every SECURITY DEFINER function in public sets empty search_path and denies anon/public
select is(
  (select count(*) from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef = true
     and not (coalesce(p.proconfig, array[]::text[]) && array['search_path=""', 'search_path='])),
  0::bigint,
  'Every SECURITY DEFINER function in public has an empty search_path'
);

select is(
  (select count(*) from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and (has_function_privilege('anon', p.oid, 'EXECUTE')
          or has_function_privilege('public', p.oid, 'EXECUTE'))),
  0::bigint,
  'No function in public is executable by anon or public'
);

-- 4. Anon cannot read ANY table in public
do $$
declare
  v_tbl text;
  v_unread integer := 0;
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{}', true);

  for v_tbl in
    select tablename from pg_tables where schemaname = 'public' order by tablename
  loop
    begin
      execute format('select count(*) from public.%I', v_tbl);
      raise exception 'Anon unexpectedly selected from public.%', v_tbl;
    exception when insufficient_privilege then
      v_unread := v_unread + 1;
    end;
  end loop;

  perform set_config('role', 'postgres', true);
  if v_unread = 0 then
    raise exception 'No public tables tested';
  end if;
end $$;
select pass('Anon cannot select from any table in public (checked dynamically)');

-- 5. Active Hospital A Admin cannot read ANY Hospital B row across every discovered clinic table
--    AND fails if any clinic table is missing RLS policies or Hospital B test fixture rows
do $$
declare
  v_tbl text;
  v_has_clinic_id boolean;
  v_pol_count integer;
  v_b_count bigint;
  v_count bigint;
  v_cb uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
begin
  for v_tbl in
    select tablename from pg_tables
    where schemaname = 'public'
      and tablename not in ('roles', 'role_permissions', 'app_errors')
    order by tablename
  loop
    select exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = v_tbl and column_name = 'clinic_id'
    ) into v_has_clinic_id;

    if not v_has_clinic_id then
      raise exception 'Table public.% lacks clinic_id protection column', v_tbl;
    end if;

    select count(*) into v_pol_count
    from pg_policies
    where schemaname = 'public' and tablename = v_tbl;

    if v_pol_count = 0 then
      raise exception 'Table public.% has no RLS policies', v_tbl;
    end if;

    execute format('select count(*) from public.%I where clinic_id = $1', v_tbl)
      into v_b_count
      using v_cb;

    if v_b_count = 0 then
      raise exception 'Table public.% has zero Hospital B fixture rows so isolation test cannot verify it', v_tbl;
    end if;
  end loop;

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);

  for v_tbl in
    select tablename from pg_tables
    where schemaname = 'public'
      and tablename not in ('roles', 'role_permissions', 'app_errors', 'payment_requests')
    order by tablename
  loop
    execute format('select count(*) from public.%I where clinic_id = $1', v_tbl)
      into v_count
      using v_cb;

    if v_count > 0 then
      raise exception 'Cross-clinic leak: Hospital A read % row(s) from public.%', v_count, v_tbl;
    end if;
  end loop;

  -- Also verify app_errors and payment_requests (which holds full phone) cannot be selected directly by authenticated
  begin
    execute 'select count(*) from public.app_errors';
    raise exception 'authenticated user could select from app_errors';
  exception when insufficient_privilege then
    null;
  end;

  begin
    execute 'select count(*) from public.payment_requests';
    raise exception 'authenticated user could select from payment_requests';
  exception when insufficient_privilege then
    null;
  end;

  perform set_config('role', 'postgres', true);
end $$;
select pass('Hospital A cannot read Hospital B across every discovered table (and rejects empty/unprotected tables)');

-- 6. Authenticated staff cannot INSERT, UPDATE, or DELETE directly in ANY public table
do $$
declare
  v_tbl text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);

  for v_tbl in
    select tablename from pg_tables where schemaname = 'public' order by tablename
  loop
    if has_table_privilege('authenticated', format('public.%I', v_tbl), 'INSERT')
       or has_table_privilege('authenticated', format('public.%I', v_tbl), 'UPDATE')
       or has_table_privilege('authenticated', format('public.%I', v_tbl), 'DELETE')
    then
      raise exception 'authenticated still holds direct write privilege on public.%', v_tbl;
    end if;
  end loop;

  perform set_config('role', 'postgres', true);
end $$;
select pass('Signed-in staff have zero direct INSERT/UPDATE/DELETE privileges on every table');

-- 7. ops log readable by Admin/Viewer, hidden from Cashier
do $$
declare
  v_cnt bigint;
begin
  insert into public.ops (id, clinic_id, type, content, staff_id, device_time, seq, status, result) values
    ('aaaaaaaa-0303-4303-8303-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'service.save', '{}'::jsonb, 'aaaaaaaa-1111-4111-8111-000000000001', now(), 3, 'ok', '{}'::jsonb);

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}', true);
  select count(*) into v_cnt from public.ops;
  if v_cnt <> 0 then
    raise exception 'Cashier saw % ops rows', v_cnt;
  end if;

  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);
  select count(*) into v_cnt from public.ops;
  if v_cnt <> 1 then
    raise exception 'Admin saw % ops rows instead of 1', v_cnt;
  end if;

  perform set_config('role', 'postgres', true);
end $$;
select pass('ops activity log is visible to Admin/Viewer and hidden from Cashier');

-- 8. Deactivated staff immediately lose RLS & RPC access even with same JWT
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*) from public.clinics), 1::bigint, 'Active cashier reads own clinic');

reset role;
update public.staff set active = false where id = 'aaaaaaaa-1111-4111-8111-000000000002';

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*) from public.clinics), 0::bigint, 'Deactivated cashier reads zero rows immediately');

select throws_ok(
  $$select public.pull_changes('pgtap-a', 0, 100)$$,
  '42501',
  'staff_inactive',
  'Deactivated staff is refused on next pull_changes call'
);

-- 11. Hospital mismatch is refused on every authenticated RPC
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.pull_changes('pgtap-b', 0, 100)$$,
  '42501',
  'hospital_mismatch',
  'Admin A is refused when sending hospital B code'
);

-- 12. Last active Admin cannot be deactivated or stripped of admin role
reset role;
select throws_ok(
  $$update public.staff set active = false where id = 'aaaaaaaa-1111-4111-8111-000000000001'$$,
  'P0001',
  'cannot_remove_last_admin',
  'Database trigger refuses deactivating last active Admin'
);

-- 13-17. Staff with must_change_password = true is refused direct reads, pull_changes, push_ops, register_device, reserve_numbers
update public.staff set must_change_password = true where id = 'aaaaaaaa-1111-4111-8111-000000000001';
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_ok(
  $$select count(*) from public.patients$$,
  '42501',
  'password_change_required',
  'Direct table read refused with password_change_required'
);
select throws_ok(
  $$select public.pull_changes('pgtap-a', 0, 10)$$,
  '42501',
  'password_change_required',
  'pull_changes refused with password_change_required'
);
select throws_ok(
  $$select public.register_device('pgtap-a', 'Desk', 'cashier')$$,
  '42501',
  'password_change_required',
  'register_device refused with password_change_required'
);
select throws_ok(
  $$select public.reserve_numbers('pgtap-a', 'patient', 10)$$,
  '42501',
  'password_change_required',
  'reserve_numbers refused with password_change_required'
);
select throws_ok(
  $$select public.push_ops('pgtap-a', '[]'::jsonb, now())$$,
  '42501',
  'password_change_required',
  'push_ops refused with password_change_required'
);

select * from finish();
rollback;
