begin;
select plan(8);
create temporary table cashier_sale_fixture as select gen_random_uuid() clinic, gen_random_uuid() actor,
  gen_random_uuid() auth_user, gen_random_uuid() device, gen_random_uuid() visit, gen_random_uuid() patient,
  gen_random_uuid() service, gen_random_uuid() payment;
insert into public.clinics(id,code,name,short_name,currency,time_zone,payment_methods,modules)
select clinic,'cashier-sale-test','Cashier test','CT','XAF','Africa/Douala',array['cash'],array['cashier','patients','reports','settings'] from cashier_sale_fixture;
insert into auth.users(id,email) select auth_user,'cashier-sale-test@example.invalid' from cashier_sale_fixture;
insert into public.staff(id,clinic_id,user_id,full_name,username,roles,active,must_change_password)
select actor,clinic,auth_user,'Test Cashier','testcashier',array['cashier'],true,false from cashier_sale_fixture;
insert into public.devices(id,clinic_id,device_number,label,department,created_by)
select device,clinic,1,'Test desk','cashier',actor from cashier_sale_fixture;
insert into public.patients(id,clinic_id,patient_number,full_name,sex,created_by)
select patient,clinic,'P-TEST','Test Patient','female',actor from cashier_sale_fixture;
insert into public.services(id,clinic_id,name,category,price,active,created_by)
select service,clinic,'Test consultation','consultation',100,true,actor from cashier_sale_fixture;
insert into public.visits(id,clinic_id,visit_number,is_walk_in,is_emergency,created_by,opened_at)
select visit,clinic,'V-SALE',true,false,actor,now() from cashier_sale_fixture;
insert into public.payments(id,clinic_id,visit_id,receipt_number,kind,method,amount,device_id,taken_at,created_by)
select payment,clinic,visit,'C1-TEST','payment','cash',100,device,now(),actor from cashier_sale_fixture;
create function pg_temp.add_to_sale() returns void language sql as $$
  select public.op_bill_add_items(clinic,actor,20,jsonb_build_object('visit_id',visit,'items',jsonb_build_array(jsonb_build_object(
    'id',gen_random_uuid(),'kind','service','service_id',service,'product_id',null,'name','Test consultation',
    'unit_name','service','unit_size',1,'quantity',1,'unit_price',100,'amount',100,'given_at',null))),now()) from cashier_sale_fixture;
$$;
select throws_ok('select pg_temp.add_to_sale()','P0001','walk_in_sale_closed','paid walk-in rejects new items');
select is((select count(*)::integer from public.bill_items where visit_id=(select visit from cashier_sale_fixture)),0,'rejected additions create no bill items');
insert into public.payments(id,clinic_id,visit_id,receipt_number,kind,method,amount,corrects_payment_id,device_id,taken_at,created_by)
select gen_random_uuid(),clinic,visit,'C1-REFUND','refund','cash',-100,payment,device,now(),actor from cashier_sale_fixture;
select throws_ok('select pg_temp.add_to_sale()','P0001','walk_in_sale_closed','full refund does not reopen a walk-in sale');
insert into public.payments(id,clinic_id,visit_id,receipt_number,kind,method,amount,corrects_payment_id,device_id,taken_at,created_by)
select gen_random_uuid(),clinic,visit,'C1-CORRECT','correction','cash',-100,payment,device,now(),actor from cashier_sale_fixture;
select throws_ok('select pg_temp.add_to_sale()','P0001','walk_in_sale_closed','correction does not reopen a completed walk-in sale');
update public.visits set is_walk_in=false,patient_id=(select patient from cashier_sale_fixture) where id=(select visit from cashier_sale_fixture);
select lives_ok('select pg_temp.add_to_sale()','identifying the patient allows further ordinary billing');
select is((select count(*)::integer from public.bill_items where visit_id=(select visit from cashier_sale_fixture)),1,'patient bill receives the new item');
select ok(not has_function_privilege('authenticated','public.op_bill_add_items(uuid,uuid,bigint,jsonb,timestamptz)','execute'),'clients cannot bypass push_ops');
select ok(position('walk_in_sale_closed' in pg_get_functiondef('public.push_ops(text,jsonb,timestamptz)'::regprocedure))>0,'push_ops recognizes the new safe rejection reason');
select * from finish();
rollback;
