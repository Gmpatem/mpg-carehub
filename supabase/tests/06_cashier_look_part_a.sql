begin;
select plan(24);

-- One hospital with a Director, an Accountant, a Treasurer and a Cashier.
insert into public.clinics (
  id, code, name, short_name, main_colour, currency, time_zone,
  payment_methods, modules, paper_width, default_language,
  unpaid_dispensing, room_charge_rule, expiry_warning_days,
  is_sample, data_version, last_seq, seq
) values (
  'aaaaaaaa-0000-0000-0000-000000000013', 'look-a', 'Look Clinic', 'LK',
  'teal', 'XAF', 'Africa/Douala',
  array['cash'], array['cashier', 'patients', 'pharmacy', 'inventory', 'reports', 'settings'],
  '80', 'en', 'warn', 'per_night', 90,
  true, 1, 100, 1
);

insert into auth.users (id, email) values
  ('10000000-0000-0000-0000-000000000011', 'dir@look.local'),
  ('10000000-0000-0000-0000-000000000012', 'acc@look.local'),
  ('10000000-0000-0000-0000-000000000013', 'tr@look.local'),
  ('10000000-0000-0000-0000-000000000014', 'cash@look.local');

insert into public.staff (id, clinic_id, user_id, full_name, username, roles, active, must_change_password, seq) values
  ('20000000-0000-0000-0000-000000000011', 'aaaaaaaa-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000011', 'Dir One', 'dir1', array['admin'], true, false, 2),
  ('20000000-0000-0000-0000-000000000012', 'aaaaaaaa-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000012', 'Acc One', 'acc1', array['accountant'], true, false, 3),
  ('20000000-0000-0000-0000-000000000013', 'aaaaaaaa-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000013', 'Tr One', 'tr1', array['treasurer'], true, false, 4),
  ('20000000-0000-0000-0000-000000000014', 'aaaaaaaa-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000014', 'Cash One', 'cash1', array['cashier'], true, false, 5);

create function pg_temp.save_service(p_id uuid, p_name text, p_price int, p_active boolean, p_seq bigint)
returns void language sql as $$
  select public.op_service_save(
    'aaaaaaaa-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000012', p_seq,
    jsonb_build_object('id', p_id, 'name', p_name, 'category', 'lab', 'price', p_price, 'active', p_active)
  );
$$;

create function pg_temp.save_drug(p_units jsonb, p_seq bigint)
returns void language sql as $$
  select public.op_product_save(
    'aaaaaaaa-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000012', p_seq,
    jsonb_build_object(
      'id', '60000000-0000-0000-0000-000000000001', 'name', 'Amoxicillin', 'strength', '500 mg',
      'form', 'capsule', 'category', 'medicine', 'smallest_unit_name', 'capsule',
      'low_stock_level', 0, 'active', true, 'units', p_units
    )
  );
$$;

create function pg_temp.staff_op(p_fn text, p_id uuid, p_seq bigint)
returns void language plpgsql as $$
begin
  execute format('select public.%I($1, $2, $3, $4, now())', p_fn)
  using 'aaaaaaaa-0000-0000-0000-000000000013'::uuid, '20000000-0000-0000-0000-000000000011'::uuid,
        p_seq, jsonb_build_object('id', p_id);
end;
$$;

-- 1. A real first price counts at once, and the others get a line about it.
select pg_temp.save_service('30000000-0000-0000-0000-000000000011', 'Malaria test', 1500, true, 101);
select is((select price from public.services where id = '30000000-0000-0000-0000-000000000011'), 1500,
  '1 first price of a service counts at once');
select is(
  (select count(*)::int from public.price_lists
   where clinic_id = 'aaaaaaaa-0000-0000-0000-000000000013' and note = 'First price'
     and status = 'confirmed' and decided_by = entered_by),
  1, '1 the others get one line about the first price');

-- 1. Switch the service off and enter the same name again, in capitals and with other spaces.
select pg_temp.save_service('30000000-0000-0000-0000-000000000011', 'Malaria test', 1500, false, 102);
select pg_temp.save_service('30000000-0000-0000-0000-000000000012', ' MALARIA  Test ', 5, true, 103);
select isnt((select price from public.services where id = '30000000-0000-0000-0000-000000000012'), 5,
  '1 a new service with an old name does not get the new price at once');
select is(
  (select count(*)::int from public.price_lists
   where clinic_id = 'aaaaaaaa-0000-0000-0000-000000000013' and status = 'waiting'),
  1, '1 the new price of an old name waits for a second yes');

-- 1. Units of a drug: old ones off and same-named new ones.
select pg_temp.save_drug('[{"id":"61000000-0000-0000-0000-000000000001","name":"capsule","size":1,"selling_price":100,"active":true},
  {"id":"61000000-0000-0000-0000-000000000002","name":"Box","size":10,"selling_price":900,"active":true}]', 104);
select is((select selling_price from public.product_units where id = '61000000-0000-0000-0000-000000000002'), 900,
  '1 first price of a unit counts at once');
select pg_temp.save_drug('[{"id":"61000000-0000-0000-0000-000000000001","name":"capsule","size":1,"selling_price":100,"active":true},
  {"id":"61000000-0000-0000-0000-000000000002","name":"Box","size":10,"selling_price":900,"active":false},
  {"id":"61000000-0000-0000-0000-000000000003","name":"BOX ","size":10,"selling_price":1,"active":true}]', 105);
select isnt((select selling_price from public.product_units where id = '61000000-0000-0000-0000-000000000003'), 1,
  '1 a new unit with an old name does not get the new price at once');
select is(
  (select (items->0->>'new_price')::int from public.price_lists
   where clinic_id = 'aaaaaaaa-0000-0000-0000-000000000013' and status = 'waiting' and seq = 105),
  1, '1 the new price of the same-named unit waits');

-- 1. Another size for a priced unit.
select pg_temp.save_drug('[{"id":"61000000-0000-0000-0000-000000000001","name":"capsule","size":5,"selling_price":100,"active":true}]', 106);
select is((select size from public.product_units where id = '61000000-0000-0000-0000-000000000001'), 1,
  '1 another size for a priced unit waits');
select public.op_price_list_confirm(
  'aaaaaaaa-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000013', 107,
  jsonb_build_object('id', (select id from public.price_lists
    where clinic_id = 'aaaaaaaa-0000-0000-0000-000000000013' and status = 'waiting' and seq = 106)), now());
select is((select size from public.product_units where id = '61000000-0000-0000-0000-000000000001'), 5,
  '1 the second yes brings the new size');

-- 2. Undo brings back exactly the state before a role change.
create function pg_temp.last_away(p_action text) returns uuid language sql as $$
  select id from public.staff_requests
  where clinic_id = 'aaaaaaaa-0000-0000-0000-000000000013' and action = p_action and status = 'approved_away'
  order by asked_at desc, seq desc limit 1;
$$;
select lives_ok(
  $$select public.admin_set_staff_roles_with_request(
    'aaaaaaaa-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000014', array['cashier', 'viewer'], true, null)$$,
  '2 role change while the Director is away');
select is((select previous_roles from public.staff_requests where id = pg_temp.last_away('set_roles')), array['cashier'],
  '3 the request keeps the roles before the change');
select pg_temp.staff_op('op_staff_request_undo', pg_temp.last_away('set_roles'), 110);
select is((select roles from public.staff where id = '20000000-0000-0000-0000-000000000014'), array['cashier'],
  '2 undo brings the old roles back');
select is((select active from public.staff where id = '20000000-0000-0000-0000-000000000014'), true,
  '2 undo of a role change does not switch the person off');

-- 2. Undo of a switch-off.
select lives_ok(
  $$select public.admin_set_staff_active_with_request(
    'aaaaaaaa-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000014', false, true, null)$$,
  '2 switch-off while the Director is away');
select pg_temp.staff_op('op_staff_request_undo', pg_temp.last_away('deactivate'), 112);
select is((select active from public.staff where id = '20000000-0000-0000-0000-000000000014'), true,
  '2 undo of a switch-off switches the person on again');

-- 5. Switching on: the request, the role and the person are checked before anything changes.
select throws_ok(
  $$select public.admin_activate_staff_with_request(
    'aaaaaaaa-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000014', true, false, true, null)$$,
  'P0001', 'staff_already_active', '5 a person who is switched on is not switched on again');
update public.staff set active = false where id = '20000000-0000-0000-0000-000000000014';
select throws_ok(
  $$select public.admin_activate_staff_with_request(
    'aaaaaaaa-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000012',
    '20000000-0000-0000-0000-000000000014', true, false, false, '50000000-0000-0000-0000-0000000000ff')$$,
  'P0001', null, '5 a wrong request is refused');
select is((select active from public.staff where id = '20000000-0000-0000-0000-000000000014'), false,
  '5 after a refused request the person is still switched off');

-- 4. The yes of the Director carries out a role change and a switch-off at once.
update public.staff set active = true where id = '20000000-0000-0000-0000-000000000014';
select public.op_staff_request_ask(
  'aaaaaaaa-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000012', 120,
  '{"id":"50000000-0000-0000-0000-000000000021","action":"set_roles","target_staff_id":"20000000-0000-0000-0000-000000000014",
    "full_name":"Cash One","username":"cash1","roles":["cashier","storekeeper"]}'::jsonb, now());
select is((select roles from public.staff where id = '20000000-0000-0000-0000-000000000014'), array['cashier'],
  '4 asking changes nothing yet');
select pg_temp.staff_op('op_staff_request_approve', '50000000-0000-0000-0000-000000000021', 121);
select is((select roles from public.staff where id = '20000000-0000-0000-0000-000000000014'), array['cashier', 'storekeeper'],
  '4 the yes of the Director gives the new roles');
select is((select status from public.staff_requests where id = '50000000-0000-0000-0000-000000000021'), 'used',
  '4 nothing is left to do after that yes');
select public.op_staff_request_ask(
  'aaaaaaaa-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000012', 122,
  '{"id":"50000000-0000-0000-0000-000000000022","action":"deactivate","target_staff_id":"20000000-0000-0000-0000-000000000014",
    "full_name":"Cash One","username":"cash1","roles":["cashier","storekeeper"]}'::jsonb, now());
select pg_temp.staff_op('op_staff_request_approve', '50000000-0000-0000-0000-000000000022', 123);
select is((select active from public.staff where id = '20000000-0000-0000-0000-000000000014'), false,
  '4 the yes of the Director switches the person off');

-- The names that carry a price belong to their hospital only.
select is(
  (select count(*)::int from public.price_names where clinic_id <> 'aaaaaaaa-0000-0000-0000-000000000013'
     and name = 'amoxicillin 500 mg' and scope = 'product:60000000-0000-0000-0000-000000000001'),
  0, 'price names stay inside one hospital');
select ok((select relrowsecurity from pg_class where oid = 'public.price_names'::regclass),
  'price names are behind row level security');

select * from finish();
rollback;
