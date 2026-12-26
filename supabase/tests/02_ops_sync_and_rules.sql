begin;
select plan(47);

do $$
declare
  v_ca uuid := '10000000-0000-4000-8000-000000000001';
  v_cb uuid := '20000000-0000-4000-8000-000000000001';
  v_dev_a uuid := '10000000-dddd-4000-8000-000000000001';
  v_dev_b uuid := '20000000-dddd-4000-8000-000000000001';
begin
  insert into auth.users (id, email) values
    ('11111111-0000-4000-8000-000000000001', 'cashier@t.local'),
    ('11111111-0000-4000-8000-000000000002', 'pharm@t.local'),
    ('11111111-0000-4000-8000-000000000003', 'store@t.local'),
    ('11111111-0000-4000-8000-000000000004', 'viewer@t.local'),
    ('11111111-0000-4000-8000-000000000005', 'admin@t.local'),
    ('22222222-0000-4000-8000-000000000001', 'cashierb@t.local'),
    ('22222222-0000-4000-8000-000000000002', 'adminb@t.local');

  insert into public.clinics (id, code, name, short_name, next_device_number) values
    (v_ca, 'clinic-a', 'Clinic Alpha', 'Alpha', 2);

  insert into public.clinics (
    id, code, name, short_name, country, currency, time_zone,
    payment_methods, modules, next_device_number
  ) values (
    v_cb, 'clinic-b', 'Dental Studio B', 'Studio B', 'US', 'USD', 'America/New_York',
    array['cash', 'card'], array['cashier', 'patients', 'reports', 'settings'], 2
  );

  insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password, seq) values
    ('11111111-1111-4111-8111-000000000001', v_ca, '11111111-0000-4000-8000-000000000001', 'Cashier', 'cashier', array['cashier'], true, false, 1),
    ('11111111-1111-4111-8111-000000000002', v_ca, '11111111-0000-4000-8000-000000000002', 'Pharm', 'pharm', array['pharmacist'], true, false, 1),
    ('11111111-1111-4111-8111-000000000003', v_ca, '11111111-0000-4000-8000-000000000003', 'Store', 'store', array['storekeeper'], true, false, 1),
    ('11111111-1111-4111-8111-000000000004', v_ca, '11111111-0000-4000-8000-000000000004', 'Viewer', 'viewer', array['viewer'], true, false, 1),
    ('11111111-1111-4111-8111-000000000005', v_ca, '11111111-0000-4000-8000-000000000005', 'Admin', 'admin', array['admin'], true, false, 1),
    ('22222222-2222-4222-8222-000000000001', v_cb, '22222222-0000-4000-8000-000000000001', 'Cashier B', 'cashierb', array['cashier'], true, false, 1),
    ('22222222-2222-4222-8222-000000000002', v_cb, '22222222-0000-4000-8000-000000000002', 'Admin B', 'adminb', array['admin'], true, false, 1);

  insert into public.devices (id, clinic_id, device_number, label, department, created_by, seq) values
    (v_dev_a, v_ca, 1, 'Cashier A1', 'cashier', '11111111-1111-4111-8111-000000000001', 1),
    (v_dev_b, v_cb, 1, 'Cashier B1', 'cashier', '22222222-2222-4222-8222-000000000002', 1);
end $$;

-- 1. Exhaustive role x op refusal returns fixed reason code 'forbidden_role'
do $$
declare
  v_sub text;
  v_op text;
  v_allowed boolean;
  v_res jsonb;
  v_counter integer := 0;
  v_roles text[] := array['cashier', 'pharmacist', 'storekeeper', 'viewer', 'admin'];
  v_role text;
  v_ops text[] := array[
    'patient.create', 'patient.update', 'service.save', 'product.save',
    'barcode.link', 'clinic.save', 'op.set_aside', 'payment.record', 'dispense.record', 'stock.receive'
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
            'device_id', '10000000-dddd-4000-8000-000000000001',
            'created_at', now()::text,
            'payload', '{}'::jsonb
          )),
          now()
        );
        if (v_res->0->>'status') <> 'rejected' or (v_res->0->>'reason') <> 'forbidden_role' then
          raise exception 'Role % should be refused op % with forbidden_role, got %', v_role, v_op, v_res;
        end if;
      end if;
    end loop;
  end loop;

  perform set_config('role', 'postgres', true);
end $$;
select pass('Every role is refused disallowed ops with fixed code forbidden_role');

-- 2. Cashier creates patient offline 3 hours earlier with accurate p_sent_at -> no clock_wrong issue created
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';

select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000001',
    'type', 'patient.create',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', (now() - interval '3 hours')::text,
    'payload', jsonb_build_object(
      'id', '50000000-0000-4000-8000-000000000001',
      'patient_number', 'P-0001',
      'full_name', 'Amina Bello',
      'sex', 'female'
    )
  )), now())->0->>'status'),
  'ok',
  'Offline work created 3h earlier succeeds when p_sent_at matches server clock'
);

select is(
  (select count(*) from public.issues where kind = 'clock_wrong' and clinic_id = '10000000-0000-4000-8000-000000000001'),
  0::bigint,
  'Offline work created 3h earlier does NOT create a clock_wrong issue'
);

-- 4. Repeated op_id gives exact same answer
select is(
  public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000001',
    'type', 'patient.create',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '50000000-0000-4000-8000-000000000001',
      'patient_number', 'P-0001',
      'full_name', 'Amina Bello',
      'sex', 'female'
    )
  )), now()),
  jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000001',
    'status', 'ok',
    'seq', 1
  )),
  'Repeating the same op_id returns identical result without mutating state'
);

-- 5. Missing p_sent_at refuses the call; wrong p_sent_at flags at most ONE open clock_wrong issue per computer across multiple ops
select throws_ok(
  $$select public.push_ops('clinic-a', '[]'::jsonb, null::timestamptz)$$,
  '22004',
  'sent_at_required',
  'Null p_sent_at refuses push_ops'
);

select is(
  (select count(*) from jsonb_array_elements(
    public.push_ops('clinic-a', jsonb_build_array(
      jsonb_build_object(
        'op_id', '40000000-0000-4000-8000-000000000011',
        'type', 'patient.create',
        'device_id', '10000000-dddd-4000-8000-000000000001',
        'created_at', (now() - interval '2 hours')::text,
        'payload', jsonb_build_object('id', '50000000-0000-4000-8000-000000000011', 'patient_number', 'P-0002', 'full_name', 'Pat Two', 'sex', 'male')
      ),
      jsonb_build_object(
        'op_id', '40000000-0000-4000-8000-000000000012',
        'type', 'patient.create',
        'device_id', '10000000-dddd-4000-8000-000000000001',
        'created_at', (now() - interval '2 hours')::text,
        'payload', jsonb_build_object('id', '50000000-0000-4000-8000-000000000012', 'patient_number', 'P-0003', 'full_name', 'Pat Three', 'sex', 'female')
      )
    ), now() - interval '15 minutes')
  ) elem where elem->>'status' = 'ok'),
  2::bigint,
  'Two ops with skewed p_sent_at still save'
);

select is(
  (select count(*) from public.issues where kind = 'clock_wrong' and resolved_at is null and clinic_id = '10000000-0000-4000-8000-000000000001'),
  1::bigint,
  'At most one open clock_wrong issue is created per computer'
);

-- 8. Missing device_id is refused with missing_device
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000013',
    'type', 'patient.create',
    'device_id', null,
    'created_at', now()::text,
    'payload', jsonb_build_object('id', '50000000-0000-4000-8000-000000000013', 'patient_number', 'P-0004', 'full_name', 'No Dev', 'sex', 'male')
  )), now())->0->>'reason'),
  'missing_device',
  'Missing device_id is refused with missing_device'
);

-- 9. Duplicate patient number returns fixed code number_in_use without leaking patient name/number in reason
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000014',
    'type', 'patient.create',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object('id', '50000000-0000-4000-8000-000000000014', 'patient_number', 'P-0001', 'full_name', 'Secret Patient Name', 'sex', 'female')
  )), now())->0->>'reason'),
  'number_in_use',
  'Duplicate patient number returns fixed code number_in_use'
);

-- 10. Status 'later' and NO stored ops row for patient_not_found, product_or_unit_not_found, unknown_device
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000015',
    'type', 'patient.update',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object('id', '59999999-0000-4000-8000-000000000001', 'full_name', 'Not Yet Synced')
  )), now())->0->>'status'),
  'later',
  'Missing target patient answers later'
);

reset role;
select is(
  (select count(*) from public.ops where id = '40000000-0000-4000-8000-000000000015'),
  0::bigint,
  'Op returning status later is NOT stored in ops'
);

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000016',
    'type', 'patient.create',
    'device_id', '10000000-dddd-4000-8000-999999999999',
    'created_at', now()::text,
    'payload', jsonb_build_object('id', '50000000-0000-4000-8000-000000000016', 'patient_number', 'P-0016', 'full_name', 'Unknown Dev', 'sex', 'male')
  )), now())->0->>'status'),
  'later',
  'Unknown device answers later so restored computer can re-register and resend'
);

-- 13. Transient server error (simulated 53100 disk_full trigger) fails the entire push_ops call instead of marking 'rejected'
reset role;
create or replace function public._test_fail_disk_full() returns trigger language plpgsql as $$
begin
  raise exception 'disk full simulated' using errcode = '53100';
end;
$$;
create trigger test_patients_disk_full before insert on public.patients
for each row when (new.patient_number = 'P-DISKFAIL') execute function public._test_fail_disk_full();

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000017',
    'type', 'patient.create',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object('id', '50000000-0000-4000-8000-000000000017', 'patient_number', 'P-DISKFAIL', 'full_name', 'Disk Fail', 'sex', 'male')
  )), now())$$,
  '53100',
  'disk full simulated',
  'Transient 53100 disk_full aborts push_ops rather than saving rejected'
);

reset role;
drop trigger test_patients_disk_full on public.patients;
drop function public._test_fail_disk_full();
select is(
  (select count(*) from public.ops where id = '40000000-0000-4000-8000-000000000017'),
  0::bigint,
  'Aborted transient error leaves no rejected record in ops so client can retry'
);

-- 15. op_id already used by Hospital A returns rejected op_id_in_use for Hospital B
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"22222222-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  public.push_ops('clinic-b', jsonb_build_array(jsonb_build_object(
    'op_id', '40000000-0000-4000-8000-000000000001',
    'type', 'patient.create',
    'device_id', '20000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object('id', '59999999-0000-4000-8000-000000000002', 'patient_number', 'P-B1', 'full_name', 'Colliding Op', 'sex', 'male')
  )), now())->0->>'reason',
  'op_id_in_use',
  'Cross-clinic reused op_id answers rejected with op_id_in_use'
);

-- 16. Non-pharmacy clinic refuses product.save with fixed reason module_disabled
set local "request.jwt.claims" to '{"sub":"22222222-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (public.push_ops('clinic-b', jsonb_build_array(jsonb_build_object(
    'op_id', '43000000-0000-4000-8000-000000000002',
    'type', 'product.save',
    'device_id', '20000000-dddd-4000-8000-000000000001',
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
  )), now())->0->>'reason'),
  'module_disabled',
  'Pharmacy op refused when clinic has pharmacy disabled'
);

-- 17. One bad op in batch of 50 is refused, other 49 save, and high P-0450 bumps next_patient_seq past 450
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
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
      'device_id', '10000000-dddd-4000-8000-000000000001',
      'created_at', now()::text,
      'payload', jsonb_build_object(
        'id', format('51000000-0000-4000-8000-%s', lpad(i::text, 12, '0')),
        'patient_number', case when i = 50 then 'P-0450' else format('P-%s', lpad((100 + i)::text, 4, '0')) end,
        'full_name', case when i = 25 then '' else 'Batch Patient ' || i end,
        'sex', 'male'
      )
    ));
  end loop;

  v_res := public.push_ops('clinic-a', v_batch, now());
  select
    count(*) filter (where elem->>'status' = 'ok'),
    count(*) filter (where elem->>'status' = 'rejected')
  into v_ok_count, v_rej_count
  from jsonb_array_elements(v_res) as elem;

  if v_ok_count <> 49 or v_rej_count <> 1 then
    raise exception 'Expected 49 ok and 1 rejected, got ok=% rejected=%', v_ok_count, v_rej_count;
  end if;
end $$;
select pass('One bad op in 50 is rejected and other 49 save');

select is(
  (public.reserve_numbers('clinic-a', 'patient', 10)->>'start')::bigint,
  451::bigint,
  'Higher patient number P-0450 saved via push_ops moved counter past 450'
);

-- 19. Restore bumps counters (+10,000 patients/visits, +100 devices) and register_device can restore existing id & number
reset role;
select is(
  (select data_version from public.mpg_mark_database_restored('clinic-a')),
  2::bigint,
  'mpg_mark_database_restored bumps data_version to 2'
);

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (public.reserve_numbers('clinic-a', 'patient', 10)->>'start')::bigint,
  10461::bigint,
  'After restore, next patient number block jumps by 10,000'
);
select is(
  (public.register_device('clinic-a', 'Restored Cashier', 'cashier', '10000000-dddd-4000-8000-000000000099'::uuid, 77)->>'device_number')::integer,
  77,
  'register_device restores free device id and number cleanly'
);
select throws_ok(
  $$select public.register_device('clinic-a', 'Conflicting Desk', 'cashier', '10000000-dddd-4000-8000-000000000098'::uuid, 77)$$,
  'P0001',
  'device_number_in_use',
  'register_device refuses reusing an existing device number for a different device id'
);

-- 23. Removing a non-sample hospital is refused
reset role;
select throws_ok(
  $$select public.mpg_remove_sample_clinic('clinic-a')$$,
  'P0001',
  'cannot_delete_non_sample_clinic',
  'mpg_remove_sample_clinic refuses deleting a non-sample hospital'
);

-- 24. New role added purely as rows works
insert into public.roles (code, name) values ('nurse', 'Nurse');
insert into public.role_permissions (role_code, action) values ('nurse', 'patient.create');
insert into auth.users (id, email) values ('11111111-0000-4000-8000-000000000009', 'nurse@t.local');
insert into public.staff (clinic_id, user_id, full_name, username, roles, active, must_change_password, seq) values
  ('10000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000009', 'Nurse N', 'nurse1', array['nurse'], true, false, 1);

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000009","role":"authenticated"}';
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '44000000-0000-4000-8000-000000000001',
    'type', 'patient.create',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '52000000-0000-4000-8000-000000000001',
      'patient_number', 'P-NURSE1',
      'full_name', 'Ward Patient',
      'sex', 'female'
    )
  )), now())->0->>'status'),
  'ok',
  'New role added purely as rows works'
);

-- 25. app_errors rejects extra field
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
  'app_errors refuses any report with extra fields'
);

-- 26. short_name > 30 chars rejected by clinics table constraint
reset role;
select throws_ok(
  $$update public.clinics set short_name = repeat('A', 31) where id = '10000000-0000-4000-8000-000000000001'$$,
  '23514',
  null,
  'clinics.short_name rejects more than 30 characters'
);

-- 27. op.set_aside refuses already-saved ops with op_already_saved
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000005","role":"authenticated"}';
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '45000000-0000-4000-8000-000000000001',
    'type', 'op.set_aside',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'refused_op_id', '44000000-0000-4000-8000-000000000001',
      'reason', 'Already on server',
      'op_type', 'patient.create',
      'op_content', jsonb_build_object('id', '52000000-0000-4000-8000-000000000001'),
      'maker_staff_id', '11111111-1111-4111-8111-000000000001',
      'op_device_time', now()::text
    )
  )), now())->0->>'reason'),
  'op_already_saved',
  'op.set_aside refuses setting aside an already saved op'
);

-- 28. op.set_aside succeeds for unapplied op and blocks its later arrival
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '45000000-0000-4000-8000-000000000002',
    'type', 'op.set_aside',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'refused_op_id', '45000000-0000-4000-8000-000000000099',
      'reason', 'Abandoned after role error',
      'op_type', 'patient.create',
      'op_content', jsonb_build_object('id', '53000000-0000-4000-8000-000000000099', 'patient_number', 'P-0099', 'full_name', 'Skip Me', 'sex', 'female'),
      'maker_staff_id', '11111111-1111-4111-8111-000000000001',
      'op_device_time', now()::text
    )
  )), now())->0->>'status'),
  'ok',
  'op.set_aside stores unapplied op details for Admin'
);

select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '45000000-0000-4000-8000-000000000099',
    'type', 'patient.create',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object('id', '53000000-0000-4000-8000-000000000099', 'patient_number', 'P-0099', 'full_name', 'Skip Me', 'sex', 'female')
  )), now())->0->>'reason'),
  'op_set_aside',
  'Set-aside op arriving later is rejected and not applied'
);

-- 30. Patient counter ignores non-P-<digits> or jumps > 100,000 above counter
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
declare
  v_before bigint;
  v_after bigint;
begin
  select next_patient_seq into v_before
  from public.clinics
  where id = '10000000-0000-4000-8000-000000000001';

  perform public.push_ops('clinic-a', jsonb_build_array(
    jsonb_build_object(
      'op_id', '46000000-0000-4000-8000-000000000001',
      'type', 'patient.create',
      'device_id', '10000000-dddd-4000-8000-000000000001',
      'created_at', now()::text,
      'payload', jsonb_build_object('id', '54000000-0000-4000-8000-000000000001', 'patient_number', 'EXT-55555', 'full_name', 'Ext Pat', 'sex', 'male')
    ),
    jsonb_build_object(
      'op_id', '46000000-0000-4000-8000-000000000002',
      'type', 'patient.create',
      'device_id', '10000000-dddd-4000-8000-000000000001',
      'created_at', now()::text,
      'payload', jsonb_build_object('id', '54000000-0000-4000-8000-000000000002', 'patient_number', 'P-999999', 'full_name', 'Huge Pat', 'sex', 'female')
    )
  ), now());

  select next_patient_seq into v_after
  from public.clinics
  where id = '10000000-0000-4000-8000-000000000001';

  perform set_config('app.test_counter_unchanged', (v_before = v_after)::text, true);
end $$;

select is(
  current_setting('app.test_counter_unchanged'),
  'true',
  'Patient counter does not advance for non-P-<digits> or numbers > 100,000 ahead'
);

-- 31. register_device refuses restored number > 1,000 above counter
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok(
  $$select public.register_device('clinic-a', 'Restored Too High', 'cashier', '10000000-dddd-4000-8000-000000000999', 5000)$$,
  'P0001',
  'invalid_device_restore_params',
  'register_device refuses restored number > 1,000 above counter'
);

-- 32. Stage 3 Step 2: services.price can be null via service.save
select is(
  (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '47000000-0000-4000-8000-000000000001',
    'type', 'service.save',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '80000000-0000-4000-8000-000000000001',
      'name', 'Unpriced Service',
      'category', 'lab',
      'price', null,
      'active', true
    )
  )), now())->0->>'status'),
  'ok',
  'service.save accepts null price'
);

reset role;
select is(
  (select price from public.services where id = '80000000-0000-4000-8000-000000000001'),
  null::integer,
  'services row stores null price'
);

-- 33-35. Stage 3 Step 2: update_device requires Admin (device.manage), enforces unique label case-insensitively, preserves last_seen
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.update_device('clinic-a', '10000000-dddd-4000-8000-000000000001', 'Renamed by Cashier', 'office')$$,
  '42501',
  'forbidden',
  'Non-Admin cannot call update_device'
);

set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000005","role":"authenticated"}';
select lives_ok(
  $$select public.register_device('clinic-a', 'Desk Two', 'office')$$,
  'Admin registers second device Desk Two'
);

select throws_ok(
  $$select public.update_device('clinic-a', '10000000-dddd-4000-8000-000000000001', 'desk two', 'pharmacy')$$,
  'P0001',
  'device_name_in_use',
  'update_device refuses duplicate computer name ignoring case'
);

reset role;
update public.devices
set last_seen = now() - interval '2 hours'
where id = '10000000-dddd-4000-8000-000000000001';

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000005","role":"authenticated"}';
do $$
declare
  v_before_seen timestamptz;
  v_after_seen timestamptz;
  v_res jsonb;
begin
  select last_seen into v_before_seen
  from public.devices where id = '10000000-dddd-4000-8000-000000000001';

  v_res := public.update_device('clinic-a', '10000000-dddd-4000-8000-000000000001', 'Front Desk', 'office');
  select last_seen into v_after_seen
  from public.devices where id = '10000000-dddd-4000-8000-000000000001';

  perform set_config('app.test_update_device_ok', (
    (v_res->>'label') = 'Front Desk'
    and (v_res->>'department') = 'office'
    and v_before_seen = v_after_seen
  )::text, true);
end $$;

select is(
  current_setting('app.test_update_device_ok'),
  'true',
  'update_device updates label and department without changing last_seen'
);

-- 36-38. Stage 3 Step 2: pull_changes updates device last_seen only if older than 5 minutes, with no new seq and no signal
do $$
declare
  v_seq_before bigint;
  v_seq_after bigint;
  v_msgs_before bigint;
  v_msgs_after bigint;
  v_seen_before timestamptz;
  v_seen_after_old timestamptz;
  v_seen_after_fresh timestamptz;
begin
  select last_seq into v_seq_before from public.clinics where id = '10000000-0000-4000-8000-000000000001';
  select count(*) into v_msgs_before from realtime.messages;
  select last_seen into v_seen_before from public.devices where id = '10000000-dddd-4000-8000-000000000001';

  perform public.pull_changes('clinic-a', v_seq_before, 1000, '10000000-dddd-4000-8000-000000000001'::uuid);

  select last_seq into v_seq_after from public.clinics where id = '10000000-0000-4000-8000-000000000001';
  select count(*) into v_msgs_after from realtime.messages;
  select last_seen into v_seen_after_old from public.devices where id = '10000000-dddd-4000-8000-000000000001';

  perform public.pull_changes('clinic-a', v_seq_after, 1000, '10000000-dddd-4000-8000-000000000001'::uuid);
  select last_seen into v_seen_after_fresh from public.devices where id = '10000000-dddd-4000-8000-000000000001';

  perform set_config('app.test_pull_last_seen', (
    v_seen_after_old > v_seen_before
    and v_seen_after_fresh = v_seen_after_old
    and v_seq_after = v_seq_before
    and v_msgs_after = v_msgs_before
  )::text, true);
end $$;

select is(
  current_setting('app.test_pull_last_seen'),
  'true',
  'pull_changes updates last_seen only if older than 5 minutes, with no new seq or signal'
);

-- 39. admin_set_staff_active refuses active: true
reset role;
select throws_ok(
  $$select public.admin_set_staff_active(
    '10000000-0000-4000-8000-000000000001',
    '11111111-1111-4111-8111-000000000005',
    '11111111-1111-4111-8111-000000000001',
    true
  )$$,
  'P0001',
  'use_activate_staff',
  'admin_set_staff_active no longer accepts p_active = true'
);

-- 40-47. Stage 4 Cashier ops, issues, immutability, and closings
reset role;
insert into public.patients (id, clinic_id, patient_number, full_name, sex, is_unknown_patient, created_by, seq) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'P-0901', 'Normal Patient', 'female', false, '11111111-1111-4111-8111-000000000001', 10),
  ('aaaaaaaa-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'P-0902', 'Unknown patient', 'unknown', true, '11111111-1111-4111-8111-000000000002', 10);

insert into public.services (id, clinic_id, name, category, price, active, created_by, seq) values
  ('bbbbbbbb-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Consult', 'consultation', 2500, true, '11111111-1111-4111-8111-000000000005', 10),
  ('bbbbbbbb-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'Unpriced Care', 'procedure', null, true, '11111111-1111-4111-8111-000000000005', 10);

insert into public.products (id, clinic_id, name, category, smallest_unit_name, active, created_by, seq) values
  ('cccccccc-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Amox 500', 'Antibiotic', 'tab', true, '11111111-1111-4111-8111-000000000005', 10);

insert into public.product_units (id, clinic_id, product_id, name, size, selling_price, active, created_by, seq) values
  ('dddddddd-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001', 'tab', 1, 100, true, '11111111-1111-4111-8111-000000000005', 10);

-- 40. Regular visit rejects bad amount and unpriced item
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (
    select jsonb_build_array(
      (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
        'op_id', '4a000000-0000-4000-8000-000000000001',
        'type', 'visit.open',
        'device_id', '10000000-dddd-4000-8000-000000000001',
        'created_at', now()::text,
        'payload', jsonb_build_object(
          'id', 'eeeeeeee-0000-4000-8000-000000000001',
          'patient_id', 'aaaaaaaa-0000-4000-8000-000000000001',
          'visit_number', 'V-00001',
          'opened_at', now()::text,
          'is_walk_in', false,
          'buyer_name', null,
          'is_emergency', false,
          'items', jsonb_build_array(jsonb_build_object(
            'id', 'ffffffff-0000-4000-8000-000000000001',
            'kind', 'service',
            'service_id', 'bbbbbbbb-0000-4000-8000-000000000001',
            'product_id', null,
            'name', 'Consult',
            'unit_name', 'service',
            'unit_size', 1,
            'quantity', 2,
            'unit_price', 2500,
            'amount', 2500,
            'given_at', null
          ))
        )
      )), now())->0->>'reason'),
      (public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
        'op_id', '4a000000-0000-4000-8000-000000000002',
        'type', 'visit.open',
        'device_id', '10000000-dddd-4000-8000-000000000001',
        'created_at', now()::text,
        'payload', jsonb_build_object(
          'id', 'eeeeeeee-0000-4000-8000-000000000002',
          'patient_id', 'aaaaaaaa-0000-4000-8000-000000000001',
          'visit_number', 'V-00002',
          'opened_at', now()::text,
          'is_walk_in', false,
          'buyer_name', null,
          'is_emergency', false,
          'items', jsonb_build_array(jsonb_build_object(
            'id', 'ffffffff-0000-4000-8000-000000000002',
            'kind', 'service',
            'service_id', 'bbbbbbbb-0000-4000-8000-000000000002',
            'product_id', null,
            'name', 'Unpriced Care',
            'unit_name', 'service',
            'unit_size', 1,
            'quantity', 1,
            'unit_price', null,
            'amount', null,
            'given_at', null
          ))
        )
      )), now())->0->>'reason')
    )
  )::text,
  '["invalid_content", "price_required"]',
  'visit.open checks amount = quantity * unit_price and rejects unpriced item on ordinary visit'
);

-- 41. Pharmacist emergency visit.open (products only per Item 10) + Admin bill.set_price + double-price refusal
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
declare
  v_svc_refused jsonb;
  v_emerg jsonb;
begin
  v_svc_refused := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000003',
    'type', 'visit.open',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', 'eeeeeeee-0000-4000-8000-000000000003',
      'patient_id', 'aaaaaaaa-0000-4000-8000-000000000001',
      'visit_number', 'V-00003',
      'opened_at', now()::text,
      'is_walk_in', false,
      'buyer_name', null,
      'is_emergency', false,
      'items', jsonb_build_array(jsonb_build_object(
        'id', 'ffffffff-0000-4000-8000-000000000003',
        'kind', 'service',
        'service_id', 'bbbbbbbb-0000-4000-8000-000000000002',
        'product_id', null,
        'name', 'Consultation',
        'unit_name', 'service',
        'unit_size', 1,
        'quantity', 1,
        'unit_price', 1000,
        'amount', 1000,
        'given_at', null
      ))
    )
  )), now());

  v_emerg := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000004',
    'type', 'visit.open',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', 'eeeeeeee-0000-4000-8000-000000000004',
      'patient_id', 'aaaaaaaa-0000-4000-8000-000000000002',
      'visit_number', 'V-00004',
      'opened_at', now()::text,
      'is_walk_in', false,
      'buyer_name', null,
      'is_emergency', true,
      'items', jsonb_build_array(jsonb_build_object(
        'id', 'ffffffff-0000-4000-8000-000000000004',
        'kind', 'product',
        'service_id', null,
        'product_id', 'cccccccc-0000-4000-8000-000000000001',
        'name', 'Unpriced Drug',
        'unit_name', 'tablet',
        'unit_size', 1,
        'quantity', 2,
        'unit_price', null,
        'amount', null,
        'given_at', null
      ))
    )
  )), now());

  perform set_config('app.test_pharm_open', (
    (v_svc_refused->0->>'reason') = 'products_only_for_pharmacist'
    and (v_emerg->0->>'status') = 'ok'
  )::text, true);
end $$;

set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000005","role":"authenticated"}';
select is(
  (
    select jsonb_build_object(
      'pharm_ok', current_setting('app.test_pharm_open'),
      'set_ok', public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
        'op_id', '4a000000-0000-4000-8000-000000000005',
        'type', 'bill.set_price',
        'device_id', '10000000-dddd-4000-8000-000000000001',
        'created_at', now()::text,
        'payload', jsonb_build_object(
          'bill_item_id', 'ffffffff-0000-4000-8000-000000000004',
          'unit_price', 1200
        )
      )), now())->0->>'status',
      'set_again', public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
        'op_id', '4a000000-0000-4000-8000-000000000006',
        'type', 'bill.set_price',
        'device_id', '10000000-dddd-4000-8000-000000000001',
        'created_at', now()::text,
        'payload', jsonb_build_object(
          'bill_item_id', 'ffffffff-0000-4000-8000-000000000004',
          'unit_price', 1500
        )
      )), now())->0->>'reason'
    )
  )::text,
  '{"set_ok": "ok", "pharm_ok": "true", "set_again": "price_already_set"}',
  'Pharmacist can open emergency unpriced visit, Admin sets price once'
);

-- 42. bill.cancel_item blocked while dispensed > returned, allowed after full return
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
begin
  perform public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000007',
    'type', 'bill.add_items',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'visit_id', 'eeeeeeee-0000-4000-8000-000000000004',
      'items', jsonb_build_array(jsonb_build_object(
        'id', 'ffffffff-0000-4000-8000-000000000007',
        'kind', 'product',
        'service_id', null,
        'product_id', 'cccccccc-0000-4000-8000-000000000001',
        'name', 'Amox 500',
        'unit_name', 'tab',
        'unit_size', 1,
        'quantity', 10,
        'unit_price', 100,
        'amount', 1000,
        'given_at', null
      ))
    )
  )), now());
end $$;

reset role;
insert into public.dispenses (id, clinic_id, visit_id, bill_item_id, quantity, kind, given_at, created_by, seq) values
  ('99999999-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000004', 'ffffffff-0000-4000-8000-000000000007', 5, 'dispense', now(), '11111111-1111-4111-8111-000000000002', 20);

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
declare
  v_blocked jsonb;
  v_after_return jsonb;
begin
  v_blocked := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000008',
    'type', 'bill.cancel_item',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object('bill_item_id', 'ffffffff-0000-4000-8000-000000000007', 'reason', 'No longer needed')
  )), now());
  perform set_config('app.test_cancel_blocked', (v_blocked->0->>'reason'), true);
end $$;

reset role;
insert into public.dispenses (id, clinic_id, visit_id, bill_item_id, quantity, kind, given_at, reason, created_by, seq) values
  ('99999999-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000004', 'ffffffff-0000-4000-8000-000000000007', 5, 'return', now(), 'Returned', '11111111-1111-4111-8111-000000000002', 21);

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  jsonb_build_array(
    current_setting('app.test_cancel_blocked'),
    public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
      'op_id', '4a000000-0000-4000-8000-000000000009',
      'type', 'bill.cancel_item',
      'device_id', '10000000-dddd-4000-8000-000000000001',
      'created_at', now()::text,
      'payload', jsonb_build_object('bill_item_id', 'ffffffff-0000-4000-8000-000000000007', 'reason', 'Returned to shelf')
    )), now())->0->>'status'
  )::text,
  '["item_already_dispensed", "ok"]',
  'bill.cancel_item refuses while dispensed > returned and succeeds after return'
);

-- 43. payment.record rejects unknown method and flags overpaid issue when balance < 0 and not admitted
do $$
declare
  v_bad jsonb;
  v_ok jsonb;
begin
  v_bad := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000010',
    'type', 'payment.record',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '77777777-0000-4000-8000-000000000001',
      'visit_id', 'eeeeeeee-0000-4000-8000-000000000004',
      'receipt_number', 'C1-00001',
      'kind', 'payment',
      'method', 'bitcoin',
      'amount', 2400,
      'reference', null,
      'taken_at', now()::text
    )
  )), now());
  v_ok := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000011',
    'type', 'payment.record',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '77777777-0000-4000-8000-000000000002',
      'visit_id', 'eeeeeeee-0000-4000-8000-000000000004',
      'receipt_number', 'C1-00002',
      'kind', 'payment',
      'method', 'cash',
      'amount', 3000,
      'reference', null,
      'taken_at', now()::text
    )
  )), now());
  perform set_config('app.test_pay_rec', jsonb_build_array(v_bad->0->>'reason', v_ok->0->>'status')::text, true);
end $$;

select is(
  (
    select (current_setting('app.test_pay_rec')::jsonb || jsonb_build_array(
      (select count(*)::text from public.issues where clinic_id = '10000000-0000-4000-8000-000000000001' and kind = 'overpaid' and record_id = '77777777-0000-4000-8000-000000000002')
    ))
  )::text,
  '["invalid_payment_method", "ok", "1"]',
  'payment.record checks hospital payment_methods and creates overpaid issue on non-admitted overpayment'
);

-- 44-45. payment.refund rejects > payment, saves concurrent offline refunds with payment_changed_twice, and payment.correct keeps original taken_at
do $$
declare
  v_too_high jsonb;
  v_ref_a jsonb;
  v_ref_b jsonb;
begin
  v_too_high := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000012',
    'type', 'payment.refund',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '77777777-0000-4000-8000-000000000003',
      'visit_id', 'eeeeeeee-0000-4000-8000-000000000004',
      'corrects_payment_id', '77777777-0000-4000-8000-000000000002',
      'receipt_number', 'C1-00003',
      'amount', 3500,
      'reason', 'Too high',
      'taken_at', now()::text
    )
  )), now());
  v_ref_a := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000013',
    'type', 'payment.refund',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '77777777-0000-4000-8000-000000000004',
      'visit_id', 'eeeeeeee-0000-4000-8000-000000000004',
      'corrects_payment_id', '77777777-0000-4000-8000-000000000002',
      'receipt_number', 'C1-00004',
      'amount', 2000,
      'reason', 'Offline A',
      'taken_at', now()::text
    )
  )), now());
  v_ref_b := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000014',
    'type', 'payment.refund',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '77777777-0000-4000-8000-000000000005',
      'visit_id', 'eeeeeeee-0000-4000-8000-000000000004',
      'corrects_payment_id', '77777777-0000-4000-8000-000000000002',
      'receipt_number', 'C1-00005',
      'amount', 2000,
      'reason', 'Offline B',
      'taken_at', now()::text
    )
  )), now());
  perform set_config('app.test_refund_twice', jsonb_build_array(
    v_too_high->0->>'reason',
    v_ref_a->0->>'status',
    v_ref_b->0->>'status'
  )::text, true);
end $$;

select is(
  (
    select (current_setting('app.test_refund_twice')::jsonb || jsonb_build_array(
      (select count(*)::text from public.issues where clinic_id = '10000000-0000-4000-8000-000000000001' and kind = 'payment_changed_twice' and record_id = '77777777-0000-4000-8000-000000000002')
    ))
  )::text,
  '["refund_exceeds_payment", "ok", "ok", "1"]',
  'payment.refund rejects > payment itself and saves overlapping offline refunds with payment_changed_twice'
);

-- 45. payment.correct + cash.close (closed-day correction goes to corrections_by_method, double close refused)
do $$
declare
  v_orig_taken timestamptz;
  v_corr_taken timestamptz;
  v_close1 jsonb;
  v_close2 jsonb;
  v_close_recheck jsonb;
  v_corr_saved jsonb;
  v_cc2 public.cash_closings%rowtype;
begin
  -- Close existing payments (3000 - 2000 - 2000 = -1000 expected cash)
  v_close1 := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000015',
    'type', 'cash.close',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '88888888-0000-4000-8000-000000000001',
      'closed_at', now()::text,
      'counted_cash', 0,
      'note', 'Closing 1',
      'payment_ids', jsonb_build_array(
        '77777777-0000-4000-8000-000000000002',
        '77777777-0000-4000-8000-000000000004',
        '77777777-0000-4000-8000-000000000005'
      )
    )
  )), now());

  -- Double close rejected
  v_close_recheck := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000016',
    'type', 'cash.close',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '88888888-0000-4000-8000-000000000002',
      'closed_at', now()::text,
      'counted_cash', 0,
      'note', null,
      'payment_ids', jsonb_build_array('77777777-0000-4000-8000-000000000002')
    )
  )), now());

  -- Correct closed payment 7777...-0002 to 2400 mtn_momo
  v_corr_saved := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000017',
    'type', 'payment.correct',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'visit_id', 'eeeeeeee-0000-4000-8000-000000000004',
      'corrects_payment_id', '77777777-0000-4000-8000-000000000002',
      'correction_payment_id', '77777777-0000-4000-8000-000000000006',
      'correction_receipt_number', 'C1-00006',
      'new_payment_id', '77777777-0000-4000-8000-000000000007',
      'new_receipt_number', 'C1-00007',
      'new_method', 'mtn_momo',
      'new_amount', 2400,
      'new_reference', 'TXN-99',
      'reason', 'Was MoMo 2400'
    )
  )), now());

  select taken_at into v_orig_taken from public.payments where id = '77777777-0000-4000-8000-000000000002';
  select taken_at into v_corr_taken from public.payments where id = '77777777-0000-4000-8000-000000000007';

  -- Close those two correction rows in closing 2 -> must populate corrections_by_method, expected = {}
  v_close2 := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000018',
    'type', 'cash.close',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'id', '88888888-0000-4000-8000-000000000003',
      'closed_at', now()::text,
      'counted_cash', 0,
      'note', 'Closing 2',
      'payment_ids', jsonb_build_array(
        '77777777-0000-4000-8000-000000000006',
        '77777777-0000-4000-8000-000000000007'
      )
    )
  )), now());

  select * into v_cc2 from public.cash_closings where id = '88888888-0000-4000-8000-000000000003';

  perform set_config('app.test_close_corr', (
    (v_close1->0->>'status') = 'ok'
    and (v_close_recheck->0->>'reason') = 'payment_already_closed'
    and (v_corr_saved->0->>'status') = 'ok'
    and v_corr_taken = v_orig_taken
    and (v_close2->0->>'status') = 'ok'
    and (v_cc2.expected_by_method = '{}'::jsonb)
    and ((v_cc2.corrections_by_method->>'cash')::integer = -3000)
    and ((v_cc2.corrections_by_method->>'mtn_momo')::integer = 2400)
    and v_cc2.difference = 0
  )::text, true);
end $$;

select is(
  current_setting('app.test_close_corr'),
  'true',
  'cash.close refuses closed payments and attributes closed-day corrections to corrections_by_method'
);

-- 46. visit_not_found and payment_not_found return status = later without saving ops
select is(
  (
    select jsonb_build_array(
      public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
        'op_id', '4a000000-0000-4000-8000-000000000019',
        'type', 'bill.add_items',
        'device_id', '10000000-dddd-4000-8000-000000000001',
        'created_at', now()::text,
        'payload', jsonb_build_object(
          'visit_id', 'eeeeeeee-9999-4000-8000-000000000099',
          'items', jsonb_build_array(jsonb_build_object(
            'id', 'ffffffff-9999-4000-8000-000000000099',
            'kind', 'service',
            'service_id', 'bbbbbbbb-0000-4000-8000-000000000001',
            'product_id', null,
            'name', 'Consult',
            'unit_name', 'service',
            'unit_size', 1,
            'quantity', 1,
            'unit_price', 2500,
            'amount', 2500,
            'given_at', null
          ))
        )
      )), now())->0->>'status',
      public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
        'op_id', '4a000000-0000-4000-8000-000000000020',
        'type', 'payment.refund',
        'device_id', '10000000-dddd-4000-8000-000000000001',
        'created_at', now()::text,
        'payload', jsonb_build_object(
          'id', '77777777-9999-4000-8000-000000000099',
          'visit_id', 'eeeeeeee-0000-4000-8000-000000000004',
          'corrects_payment_id', '77777777-9999-4000-8000-000000000098',
          'receipt_number', 'C1-00099',
          'amount', 500,
          'reason', 'Wait',
          'taken_at', now()::text
        )
      )), now())->0->>'status'
    )
  )::text,
  '["later", "later"]',
  'Missing visit or payment replies later without storing op'
);

-- 47. visit.move moves unknown emergency visit to identified patient while keeping is_emergency = true
do $$
declare
  v_move jsonb;
begin
  v_move := public.push_ops('clinic-a', jsonb_build_array(jsonb_build_object(
    'op_id', '4a000000-0000-4000-8000-000000000021',
    'type', 'visit.move',
    'device_id', '10000000-dddd-4000-8000-000000000001',
    'created_at', now()::text,
    'payload', jsonb_build_object(
      'visit_id', 'eeeeeeee-0000-4000-8000-000000000004',
      'target_patient_id', 'aaaaaaaa-0000-4000-8000-000000000001'
    )
  )), now());
  perform set_config('app.test_visit_move', (v_move->0->>'status'), true);
end $$;

select is(
  jsonb_build_array(
    current_setting('app.test_visit_move'),
    (select (patient_id = 'aaaaaaaa-0000-4000-8000-000000000001' and is_emergency = true and is_walk_in = false)::text from public.visits where id = 'eeeeeeee-0000-4000-8000-000000000004')
  )::text,
  '["ok", "true"]',
  'visit.move assigns unknown emergency visit to patient while keeping is_emergency'
);

reset role;
select * from finish();
rollback;