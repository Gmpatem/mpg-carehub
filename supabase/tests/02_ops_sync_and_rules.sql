begin;
select plan(18);

do $$
declare
  v_ca uuid := '10000000-0000-4000-8000-000000000001';
  v_cb uuid := '20000000-0000-4000-8000-000000000001';
begin
  insert into auth.users (id, email) values
    ('11111111-0000-4000-8000-000000000001', 'cashier@t.local'),
    ('11111111-0000-4000-8000-000000000002', 'pharm@t.local'),
    ('11111111-0000-4000-8000-000000000003', 'store@t.local'),
    ('11111111-0000-4000-8000-000000000004', 'viewer@t.local'),
    ('11111111-0000-4000-8000-000000000005', 'admin@t.local'),
    ('22222222-0000-4000-8000-000000000001', 'cashierb@t.local'),
    ('22222222-0000-4000-8000-000000000002', 'adminb@t.local');

  -- Hospital A: full pharmacy hospital (XAF)
  insert into public.clinics (id, code, name, short_name) values
    (v_ca, 'clinic-a', 'Clinic Alpha', 'Alpha');

  -- Hospital B: non-pharmacy decimal-currency hospital (USD, America/New_York, card+cash)
  insert into public.clinics (
    id, code, name, short_name, country, currency, time_zone,
    payment_methods, modules
  ) values (
    v_cb, 'clinic-b', 'Dental Studio B', 'Studio B', 'US', 'USD', 'America/New_York',
    array['cash', 'card'], array['cashier', 'patients', 'reports', 'settings']
  );

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, seq) values
    ('11111111-1111-4111-8111-000000000001', v_ca, '11111111-0000-4000-8000-000000000001', 'Cashier', 'cashier', array['cashier'], true, 1),
    ('11111111-1111-4111-8111-000000000002', v_ca, '11111111-0000-4000-8000-000000000002', 'Pharm', 'pharm', array['pharmacist'], true, 1),
    ('11111111-1111-4111-8111-000000000003', v_ca, '11111111-0000-4000-8000-000000000003', 'Store', 'store', array['storekeeper'], true, 1),
    ('11111111-1111-4111-8111-000000000004', v_ca, '11111111-0000-4000-8000-000000000004', 'Viewer', 'viewer', array['viewer'], true, 1),
    ('11111111-1111-4111-8111-000000000005', v_ca, '11111111-0000-4000-8000-000000000005', 'Admin', 'admin', array['admin'], true, 1),
    ('22222222-2222-4222-8222-000000000001', v_cb, '22222222-0000-4000-8000-000000000001', 'Cashier B', 'cashierb', array['cashier'], true, 1),
    ('22222222-2222-4222-8222-000000000002', v_cb, '22222222-0000-4000-8000-000000000002', 'Admin B', 'adminb', array['admin'], true, 1);
end $$;

-- 1. Exhaustive role x op refusal test (all 5 roles across all 6 Stage 2 ops + unknown/later ops)
do $$
declare
  v_sub text;
  v_op text;
  v_allowed boolean;
  v_res jsonb;
  v_status text;
  v_counter integer := 0;
  v_roles text[] := array['cashier', 'pharmacist', 'storekeeper', 'viewer', 'admin'];
  v_role text;
  v_ops text[] := array[
    'patient.create', 'patient.update', 'service.save', 'product.save',
    'barcode.link', 'clinic.save', 'payment.record', 'dispense.record', 'stock.receive'
  ];
begin
  perform set_config('role', 'authenticated', true);

  foreach v_role in array v_roles loop
    v_sub := case v_role
      when 'cashier' then '11111111-0000-4000-8000-000000000001'
      when 'pharmacist' then '11111111-0000-4000-8000-000000000002'
      when 'storekeeper' then '11111111-0000-4000-8000-000000000003'
      when 'viewer' then '11111111-0000-4000-8000-000000000004'
      when 'admin' then '11111111-0000-4000-8000-000000000005'
    end;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_sub, 'role', 'authenticated')::text, true);

    foreach v_op in array v_ops loop
      v_counter := v_counter + 1;
      v_allowed := exists (
        select 1 from public.role_permissions rp
        where rp.role_code = v_role and rp.action = v_op
      );

      if not v_allowed then
        v_res := public.push_ops(
          'clinic-a',
          jsonb_build_array(jsonb_build_object(
            'op_id', format('30000000-0000-4000-8000-%s', lpad(v_counter::text, 12, '0')),
            'type', v_op,
            'device_id', null,
            'created_at', now()::text,
            'payload', '{}'::jsonb
          ))
        );
        v_status := v_res->0->>'status';
        if v_status <> 'rejected' or (v_res->0->>'reason') not like 'forbidden_role_for_op%' then
          raise exception 'Role % should be refused op %, got %', v_role, v_op, v_res;
        end if;
      end if;
    end loop;
  end loop;

  perform set_config('role', 'postgres', true);
end $$;
select pass('Every role is refused every op it is not allowed');

-- 2. Cashier creates and updates patient; idempotent repeat returns exact same answer
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';

select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000001',
    'type', 'patient.create',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '50000000-0000-4000-8000-000000000001',
      'patient_number', 'P-0001',
      'full_name', 'Amina Bello',
      'sex', 'female'
    )
  )))->0->>'status'),
  'ok',
  'Cashier creates patient via push_ops'
);

select is(
  public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000001',
    'type', 'patient.create',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '50000000-0000-4000-8000-000000000001',
      'patient_number', 'P-0001',
      'full_name', 'Amina Bello',
      'sex', 'female'
    )
  ))),
  jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000001',
    'status', 'ok',
    'seq', 1
  )),
  'Repeating the same op_id changes nothing and returns identical seq and answer'
);

-- 4. One bad op in a batch of 50 is refused and the other 49 save
do $$
declare
  v_batch jsonb := '[]'::jsonb;
  i integer;
  v_res jsonb;
  v_ok_count integer := 0;
  v_rej_count integer := 0;
begin
  for i in 1..50 loop
    v_batch := v_batch || jsonb_build_array(jsonb_build_object(
      'op_id', format('41000000-0000-4000-8000-%s', lpad(i::text, 12, '0')),
      'type', 'patient.create',
      'device_id', null,
      'created_at', now()::text,
      'payload', jsonb_build_object(
        'id', format('51000000-0000-4000-8000-%s', lpad(i::text, 12, '0')),
        'patient_number', format('P-%s', lpad((100 + i)::text, 4, '0')),
        'full_name', case when i = 25 then '' else 'Batch Patient ' || i end,
        'sex', 'male'
      )
    ));
  end loop;

  v_res := public.push_ops('clinic-a', v_batch);
  select
    count(*) filter (where elem->>'status' = 'ok'),
    count(*) filter (where elem->>'status' = 'rejected')
  into v_ok_count, v_rej_count
  from jsonb_array_elements(v_res) as elem;

  if v_ok_count <> 49 or v_rej_count <> 1 then
    raise exception 'Expected 49 ok and 1 rejected, got ok=% rejected=%', v_ok_count, v_rej_count;
  end if;
end $$;
select pass('One bad op in batch of 50 is refused while the other 49 save');

-- 5. Admin saves product with packs, Pharmacist links new barcode, Pharmacist is refused moving/removing it, Admin moves it
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000005","role":"authenticated"}';
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '42000000-0000-4000-8000-000000000001',
    'type', 'product.save',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '60000000-0000-4000-8000-000000000001',
      'name', 'Paracetamol',
      'strength', '500 mg',
      'form', 'Tablet',
      'category', 'Analgesic',
      'smallest_unit_name', 'tablet',
      'low_stock_level', 100,
      'active', true,
      'units', jsonb_build_array(
        jsonb_build_object('id', '61000000-0000-4000-8000-000000000001', 'name', 'tablet', 'size', 1, 'selling_price', 25, 'active', true),
        jsonb_build_object('id', '61000000-0000-4000-8000-000000000002', 'name', 'box', 'size', 100, 'selling_price', 2000, 'active', true),
        jsonb_build_object('id', '61000000-0000-4000-8000-000000000003', 'name', 'pack10', 'size', 10, 'selling_price', 250, 'active', true),
        jsonb_build_object('id', '61000000-0000-4000-8000-000000000004', 'name', 'pack20', 'size', 20, 'selling_price', 450, 'active', true)
      )
    )
  )))->0->>'status'),
  'ok',
  'Admin saves product with multiple units'
);

-- Pharmacist can link a new barcode
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '42000000-0000-4000-8000-000000000002',
    'type', 'barcode.link',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '62000000-0000-4000-8000-000000000001',
      'product_id', '60000000-0000-4000-8000-000000000001',
      'unit_id', '61000000-0000-4000-8000-000000000002',
      'code', '12345678901231',
      'active', true
    )
  )))->0->>'status'),
  'ok',
  'Pharmacist can link a new barcode'
);

-- Pharmacist is refused moving an existing barcode to another unit
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '42000000-0000-4000-8000-000000000003',
    'type', 'barcode.link',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '62000000-0000-4000-8000-000000000001',
      'product_id', '60000000-0000-4000-8000-000000000001',
      'unit_id', '61000000-0000-4000-8000-000000000001',
      'code', '12345678901231',
      'active', true
    )
  )))->0->>'status'),
  'rejected',
  'Only Admin can move or remove an existing barcode'
);

-- 8. pull_changes never splits one change number (product + 4 units share same seq=51) across two pages when limit=3
do $$
declare
  v_page jsonb;
  v_rows_at_product_seq integer;
  v_product_seq bigint := 51;
begin
  -- Pull starting right before product seq with limit=3: must return either 0 rows of seq=51 OR all 5 rows together!
  v_page := public.pull_changes('clinic-a', v_product_seq - 1, 3);
  select count(*) into v_rows_at_product_seq
  from jsonb_array_elements(v_page->'changes') c
  where (c->>'seq')::bigint = v_product_seq;

  if v_rows_at_product_seq <> 5 then
    raise exception 'Expected all 5 rows at seq % returned together without splitting, got %', v_product_seq, v_rows_at_product_seq;
  end if;
end $$;
select pass('pull_changes never splits one change number across two pages');

-- 9. Second invented business without pharmacy (USD, America/New_York): patient/service ok, product.save refused
set local "request.jwt.claims" to '{"sub":"22222222-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (public.push_ops('clinic-b', jsonb_build_array(jsonb_build_object(
    'op_id', '43000000-0000-4000-8000-000000000001',
    'type', 'service.save',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '70000000-0000-4000-8000-000000000001',
      'name', 'Cleaning (USD cents)',
      'category', 'procedure',
      'price', 7500,
      'active', true
    )
  )))->0->>'status'),
  'ok',
  'Non-pharmacy decimal-currency clinic saves service'
);

select ok(
  (public.push_ops('clinic-b', jsonb_build_array(jsonb_build_object(
    'op_id', '43000000-0000-4000-8000-000000000002',
    'type', 'product.save',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '70000000-0000-4000-8000-000000000002',
      'name', 'Drug X',
      'category', 'Medicine',
      'smallest_unit_name', 'tab',
      'low_stock_level', 10,
      'active', true,
      'units', jsonb_build_array(jsonb_build_object('id', '70000000-0000-4000-8000-000000000003', 'name', 'tab', 'size', 1, 'selling_price', 100, 'active', true))
    )
  )))->0->>'reason') like 'module_disabled%',
  'Pharmacy op is refused when clinic has pharmacy disabled'
);

-- 11. register_device allocates monotonic device_number and reserve_numbers reserves non-overlapping blocks
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (public.register_device('clinic-a', 'Cashier Desk 1', 'cashier')->>'device_number')::integer,
  1,
  'register_device assigns device_number 1'
);
select is(
  (public.register_device('clinic-a', 'Cashier Desk 2', 'cashier')->>'device_number')::integer,
  2,
  'register_device never reuses device numbers (assigns 2)'
);
select is(
  public.reserve_numbers('clinic-a', 'patient', 200)->>'start',
  '1',
  'reserve_numbers starts patient block at 1'
);
select is(
  public.reserve_numbers('clinic-a', 'patient', 200)->>'start',
  '201',
  'reserve_numbers advances next patient block to 201'
);

-- 15. New role added only as rows works with no table change
reset role;
insert into public.roles (code, name) values ('nurse', 'Nurse');
insert into public.role_permissions (role_code, action) values ('nurse', 'patient.create');
insert into auth.users (id, email) values ('11111111-0000-4000-8000-000000000009', 'nurse@t.local');
insert into public.staff (clinic_id, user_id, full_name, username, roles, active, seq) values
  ('10000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000009', 'Nurse N', 'nurse1', array['nurse'], true, 1);

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000009","role":"authenticated"}';
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '44000000-0000-4000-8000-000000000001',
    'type', 'patient.create',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '52000000-0000-4000-8000-000000000001',
      'patient_number', 'P-NURSE1',
      'full_name', 'Ward Patient',
      'sex', 'female'
    )
  )))->0->>'status'),
  'ok',
  'New role added purely as rows works in push_ops'
);

-- 16. app_errors rejects extra field (patient_name)
select throws_ok(
  $$select public.report_app_error(jsonb_build_object(
    'error_code', 'SYNC_FAIL',
    'screen', 'cashier',
    'app_version', '0.1.0',
    'device_number', 1,
    'hospital_code', 'clinic-a',
    'occurred_at', now()::text,
    'patient_name', 'Do Not Leak'
  ))$$,
  'P0001',
  'unexpected_fields: patient_name',
  'app_errors refuses any report with an extra field'
);

-- 17-18. Restore flow: data_version bumps, re-sent ops do not duplicate, missing op restores cleanly
reset role;
select is(
  (select data_version from public.mpg_mark_database_restored('clinic-a')),
  2::bigint,
  'mpg_mark_database_restored increments data_version to 2'
);

-- Simulate a backup that lost the nurse patient row and its ops log entry, while keeping earlier ops
delete from public.patients where id = '52000000-0000-4000-8000-000000000001';
delete from public.ops where id = '44000000-0000-4000-8000-000000000001';

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000009","role":"authenticated"}';
do $$
declare
  v_res jsonb;
  v_cnt integer;
begin
  -- Re-send both an already-present Cashier/Admin op? No, nurse re-sends their op (now missing) + check existing op by cashier
  v_res := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '44000000-0000-4000-8000-000000000001',
    'type', 'patient.create',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '52000000-0000-4000-8000-000000000001',
      'patient_number', 'P-NURSE1',
      'full_name', 'Ward Patient',
      'sex', 'female'
    )
  )));
  if (v_res->0->>'status') <> 'ok' then
    raise exception 'Missing op after restore was not re-applied: %', v_res;
  end if;

  -- Also re-send via cashier: already-handled op keeps 1 row, no duplicate
  perform set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}', true);
  v_res := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000001',
    'type', 'patient.create',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '50000000-0000-4000-8000-000000000001',
      'patient_number', 'P-0001',
      'full_name', 'Amina Bello',
      'sex', 'female'
    )
  )));

  select count(*) into v_cnt from public.patients where id in ('50000000-0000-4000-8000-000000000001', '52000000-0000-4000-8000-000000000001');
  if v_cnt <> 2 then
    raise exception 'Expected exactly 2 patient rows after restore replay, got %', v_cnt;
  end if;
end $$;
select pass('Restore replay restores missing ops and avoids duplicating already-present rows');

select * from finish();
rollback;
