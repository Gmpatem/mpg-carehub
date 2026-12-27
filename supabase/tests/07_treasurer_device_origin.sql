begin;
select plan(10);

create temporary table origin_fixture as select gen_random_uuid() clinic, gen_random_uuid() actor,
  gen_random_uuid() auth_user, gen_random_uuid() device, gen_random_uuid() visit, gen_random_uuid() bill;
insert into public.clinics(id, code, name, short_name, currency, time_zone, payment_methods, modules)
select clinic, 'origin-test', 'Origin test hospital', 'OT', 'XAF', 'Africa/Douala', array['cash'], array['cashier','patients','pharmacy','inventory','reports','settings'] from origin_fixture;
insert into auth.users(id, email) select auth_user, 'origin-test@example.invalid' from origin_fixture;
insert into public.staff(id, clinic_id, user_id, full_name, username, roles, active, must_change_password)
select actor, clinic, auth_user, 'Test Actor', 'origin-actor', array['admin'], true, false from origin_fixture;
insert into public.devices(id, clinic_id, device_number, label, department, created_by)
select device, clinic, 1, 'Pharmacy test', 'pharmacy', actor from origin_fixture;
insert into public.visits(id, clinic_id, visit_number, is_walk_in, is_emergency, created_by, opened_at)
select visit, clinic, 'V-ORIGIN', true, false, actor, now() from origin_fixture;
insert into public.bill_items(id, clinic_id, visit_id, kind, name, unit_name, unit_size, quantity, unit_price, amount, created_by)
select bill, clinic, visit, 'product', 'Test item', 'tablet', 1, 1, 100, 100, actor from origin_fixture;
insert into public.stock_documents(id, clinic_id, kind, doc_date, created_by, seq)
select gen_random_uuid(), clinic, 'delivery', current_date, actor, n from origin_fixture cross join unnest(array[1,100,103,104,105]) n;
insert into public.stock_requests(id, clinic_id, asked_by, lines, status, created_by, seq)
select gen_random_uuid(), clinic, actor, '[{"quantity":1}]'::jsonb, 'open', actor, 101 from origin_fixture;
insert into public.dispenses(id, clinic_id, visit_id, bill_item_id, quantity, kind, given_at, created_by, seq)
select gen_random_uuid(), clinic, visit, bill, 1, 'dispense', now(), actor, 102 from origin_fixture;

create function pg_temp.origin_op(p_type text, p_status text, p_seq bigint, p_device boolean default true)
returns void language sql as $$
  insert into public.ops(id, clinic_id, type, content, staff_id, device_id, device_time, seq, status, result)
  select gen_random_uuid(), clinic, p_type, '{}'::jsonb, actor, case when p_device then device else null end, now(), p_seq, p_status, '{}'::jsonb from origin_fixture;
$$;
select pg_temp.origin_op('stock.receive','ok',100);
select is((select device_id from public.stock_documents where seq=100 and clinic_id=(select clinic from origin_fixture)), (select device from origin_fixture), 'new stock documents retain their originating computer');
select pg_temp.origin_op('stock.request','ok',101);
select is((select device_id from public.stock_requests where clinic_id=(select clinic from origin_fixture)), (select device from origin_fixture), 'new stock requests retain their originating computer');
select pg_temp.origin_op('dispense.record','ok',102);
select is((select device_id from public.dispenses where clinic_id=(select clinic from origin_fixture)), (select device from origin_fixture), 'new dispensing retains its originating computer');
select is((select device_id from public.stock_documents where seq=1 and clinic_id=(select clinic from origin_fixture)), null::uuid, 'historical activity remains explicitly unassigned');
select pg_temp.origin_op('stock.confirm_transfer','ok',103);
select is((select device_id from public.stock_documents where seq=103 and clinic_id=(select clinic from origin_fixture)), null::uuid, 'confirming an existing document cannot reattribute its origin');
select pg_temp.origin_op('stock.receive','rejected',104);
select is((select device_id from public.stock_documents where seq=104 and clinic_id=(select clinic from origin_fixture)), null::uuid, 'rejected operations do not stamp a device');
select pg_temp.origin_op('stock.receive','ok',105,false);
select is((select device_id from public.stock_documents where seq=105 and clinic_id=(select clinic from origin_fixture)), null::uuid, 'operations without an origin do not invent attribution');
select ok(not has_function_privilege('authenticated','public.stamp_operational_device()','execute'), 'staff cannot call the stamping function');
select ok(not has_function_privilege('anon','public.stamp_operational_device()','execute'), 'anonymous callers cannot call the stamping function');
select ok(not has_table_privilege('authenticated','public.ops','insert'), 'clients cannot forge successful operations');

select * from finish();
rollback;
