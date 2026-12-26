begin;
select plan(12);

-- Setup clinic A with Director, Accountant, and Treasurer
insert into public.clinics (
  id, code, name, short_name, main_colour, currency, time_zone,
  payment_methods, modules, paper_width, default_language,
  unpaid_dispensing, room_charge_rule, expiry_warning_days,
  is_sample, data_version, last_seq, seq
) values (
  'aaaaaaaa-0000-0000-0000-000000000012', 'pr12-fix', 'PR12 Clinic', 'P12',
  'teal', 'XAF', 'Africa/Douala',
  array['cash'], array['cashier', 'patients', 'pharmacy', 'inventory', 'reports', 'settings'],
  '80', 'en', 'warn', 'per_night', 90,
  true, 1, 100, 1
);

insert into auth.users (id, email) values
  ('10000000-0000-0000-0000-000000000001', 'dir@pr12.local'),
  ('10000000-0000-0000-0000-000000000002', 'acc@pr12.local'),
  ('10000000-0000-0000-0000-000000000003', 'tr@pr12.local'),
  ('10000000-0000-0000-0000-000000000004', 'new1@pr12.local'),
  ('10000000-0000-0000-0000-000000000005', 'new2@pr12.local');

insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password, seq) values
  ('20000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000001', 'Dir One', 'dir1', array['admin'], true, false, 2),
  ('20000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000002', 'Acc One', 'acc1', array['accountant'], true, false, 3),
  ('20000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000003', 'Tr One', 'tr1', array['treasurer'], true, false, 4);

insert into public.services (id, clinic_id, name, category, price, active, created_by, seq) values
  ('30000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000012', 'Consult', 'consultation', 1500, true, '20000000-0000-0000-0000-000000000001', 5);

-- #2: Backdated client p_created_at (5 days ago) MUST NOT bypass 3-day server wait
select public.op_price_list_enter(
  'aaaaaaaa-0000-0000-0000-000000000012',
  '20000000-0000-0000-0000-000000000002',
  101,
  jsonb_build_object(
    'id', '40000000-0000-0000-0000-000000000001',
    'kind', 'prices',
    'note', 'Backdated',
    'items', jsonb_build_array(jsonb_build_object(
      'target_type', 'service',
      'target_id', '30000000-0000-0000-0000-000000000001',
      'new_price', 2500
    ))
  ),
  now() - interval '5 days'
);

select throws_ok(
  $$select public.op_price_list_let_count(
    'aaaaaaaa-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000002',
    102,
    '{"id":"40000000-0000-0000-0000-000000000001"}'::jsonb,
    now()
  )$$,
  'P0001',
  'too_early',
  '#2 backdated client timestamp cannot bypass 3-day server arrival wait'
);

select ok(
  (select server_entered_at > now() - interval '1 minute' from public.price_lists where id = '40000000-0000-0000-0000-000000000001'),
  '#2 server_entered_at records server arrival time'
);

-- #2: After 3 days on server clock, let_count succeeds
update public.price_lists
set server_entered_at = now() - interval '3 days 1 minute'
where id = '40000000-0000-0000-0000-000000000001';

select lives_ok(
  $$select public.op_price_list_let_count(
    'aaaaaaaa-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000002',
    103,
    '{"id":"40000000-0000-0000-0000-000000000001"}'::jsonb,
    now()
  )$$,
  '#2 let_count succeeds after 3 server days'
);

-- #3: Approved staff request is owner-only, exact-match, and single-use
insert into public.staff_requests (
  id, clinic_id, action, target_staff_id, full_name, username, roles,
  status, asked_by, asked_at, decided_by, decided_at, created_by, created_at, seq
) values (
  '50000000-0000-0000-0000-000000000001',
  'aaaaaaaa-0000-0000-0000-000000000012',
  'add', null, 'Linda Kome', 'linda', array['cashier'],
  'approved',
  '20000000-0000-0000-0000-000000000002', now(),
  '20000000-0000-0000-0000-000000000001', now(),
  '20000000-0000-0000-0000-000000000002', now(), 104
);

select throws_ok(
  $$select public.admin_create_staff_with_request(
    'aaaaaaaa-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000003', -- Treasurer, not Accountant who asked
    '10000000-0000-0000-0000-000000000004',
    'Linda Kome', 'linda', array['cashier'], true, false,
    '50000000-0000-0000-0000-000000000001'
  )$$,
  'P0001',
  'request_wrong_owner',
  '#3 another office person cannot use someone else''s approved request'
);

select throws_ok(
  $$select public.admin_create_staff_with_request(
    'aaaaaaaa-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000004',
    'Different Name', 'linda', array['cashier'], true, false,
    '50000000-0000-0000-0000-000000000001'
  )$$,
  'P0001',
  'request_mismatch',
  '#3 cannot alter name/roles when fulfilling an approved request'
);

select lives_ok(
  $$select public.admin_create_staff_with_request(
    'aaaaaaaa-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000004',
    'Linda Kome', 'linda', array['cashier'], true, false,
    '50000000-0000-0000-0000-000000000001'
  )$$,
  '#3 exact match by requester succeeds'
);

select is(
  (select status from public.staff_requests where id = '50000000-0000-0000-0000-000000000001'),
  'used',
  '#3 fulfilled request is marked used (hidden from Ready to start)'
);

select throws_ok(
  $$select public.admin_create_staff_with_request(
    'aaaaaaaa-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000005',
    'Linda Kome', 'linda2', array['cashier'], true, false,
    '50000000-0000-0000-0000-000000000001'
  )$$,
  'P0001',
  'request_already_answered',
  '#3 approved request cannot be reused a second time'
);

-- #4 & #5: approve_away atomically creates staff + request; Director undo sets undone_by_director
select lives_ok(
  $$select public.admin_create_staff_with_request(
    'aaaaaaaa-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000005',
    'Samuel Mbarga', 'samuel', array['cashier'], true, true, null
  )$$,
  '#5 atomic approve_away creates staff and request in one transaction'
);

select public.op_staff_request_undo(
  'aaaaaaaa-0000-0000-0000-000000000012',
  '20000000-0000-0000-0000-000000000001',
  110,
  jsonb_build_object(
    'id', (select id from public.staff_requests where username = 'samuel' and status = 'approved_away')
  ),
  now()
);

select throws_ok(
  $$select public.admin_activate_staff_with_request(
    'aaaaaaaa-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000002',
    (select id from public.staff where username = 'samuel' and clinic_id = 'aaaaaaaa-0000-0000-0000-000000000012'),
    true, false, true, null
  )$$,
  'P0001',
  'director_only_reactivate',
  '#4 Accountant cannot switch on a person the Director undid'
);

-- #4: Non-Director password reset records a reset_password / done trace
select lives_ok(
  $$select public.admin_mark_staff_password_reset_with_request(
    'aaaaaaaa-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000002',
    (select id from public.staff where username = 'linda' and clinic_id = 'aaaaaaaa-0000-0000-0000-000000000012'),
    true, false
  )$$,
  '#4 non-Director password reset records synced trace'
);

select is(
  (select count(*)::int from public.staff_requests where clinic_id = 'aaaaaaaa-0000-0000-0000-000000000012' and action = 'reset_password' and status = 'done'),
  1,
  '#4 password reset trace exists in staff_requests'
);

select * from finish();
rollback;
