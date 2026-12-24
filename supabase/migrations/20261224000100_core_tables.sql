-- Stage 2 Part 1: Core schema, tables, constraints, triggers, indexes, and storage bucket

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pgtap with schema extensions;

-- Roles and permissions live in rows so adding a new role requires no DDL change.
create table public.roles (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text not null check (length(btrim(name)) between 1 and 80),
  description text not null default '',
  created_at timestamptz not null default now()
);

create table public.role_permissions (
  role_code text not null references public.roles(code) on delete cascade,
  action text not null check (action ~ '^[a-z][a-z0-9_.]{1,63}$'),
  primary key (role_code, action)
);

insert into public.roles (code, name, description) values
  ('cashier', 'Cashier', 'Patients, visits, admissions, billing, payments, cash closings'),
  ('pharmacist', 'Pharmacist', 'Dispensing, returns, emergency visits, barcode linking'),
  ('storekeeper', 'Storekeeper', 'Stock receipts, transfers, counts, barcode linking'),
  ('viewer', 'Viewer', 'Reports and activity log viewing'),
  ('admin', 'Admin', 'Staff, hospital profile, prices, products, issues, reports, activity log');

insert into public.role_permissions (role_code, action) values
  -- Cashier
  ('cashier', 'patient.create'),
  ('cashier', 'patient.update'),
  ('cashier', 'visit.open'),
  ('cashier', 'visit.move'),
  ('cashier', 'visit.admit'),
  ('cashier', 'visit.change_bed'),
  ('cashier', 'visit.discharge'),
  ('cashier', 'bill.add_items'),
  ('cashier', 'bill.cancel_item'),
  ('cashier', 'payment.record'),
  ('cashier', 'payment.refund'),
  ('cashier', 'payment.correct'),
  ('cashier', 'cash.close'),
  ('cashier', 'device.register'),
  ('cashier', 'numbers.reserve'),
  -- Pharmacist
  ('pharmacist', 'visit.open'),
  ('pharmacist', 'dispense.record'),
  ('pharmacist', 'dispense.return'),
  ('pharmacist', 'barcode.link'),
  ('pharmacist', 'device.register'),
  ('pharmacist', 'numbers.reserve'),
  -- Storekeeper
  ('storekeeper', 'stock.receive'),
  ('storekeeper', 'stock.transfer'),
  ('storekeeper', 'stock.count'),
  ('storekeeper', 'stock.opening'),
  ('storekeeper', 'barcode.link'),
  ('storekeeper', 'device.register'),
  ('storekeeper', 'numbers.reserve'),
  -- Viewer
  ('viewer', 'ops.read'),
  ('viewer', 'reports.view'),
  ('viewer', 'device.register'),
  ('viewer', 'numbers.reserve'),
  -- Admin
  ('admin', 'bill.set_price'),
  ('admin', 'stock.opening'),
  ('admin', 'barcode.link'),
  ('admin', 'service.save'),
  ('admin', 'product.save'),
  ('admin', 'clinic.save'),
  ('admin', 'issue.resolve'),
  ('admin', 'ops.read'),
  ('admin', 'reports.view'),
  ('admin', 'staff.manage'),
  ('admin', 'brand.manage'),
  ('admin', 'device.register'),
  ('admin', 'numbers.reserve');

-- Hospitals
create table public.clinics (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid generated always as (id) stored,
  code text not null unique check (code ~ '^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$'),
  name text not null check (length(btrim(name)) between 1 and 200),
  short_name text not null check (length(btrim(short_name)) between 1 and 30),
  is_sample boolean not null default false,
  logo text check (logo is null or (length(logo) <= 72000 and logo ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$')),
  main_colour text not null default 'teal' check (main_colour in ('teal', 'blue', 'green', 'purple', 'plum', 'slate')),
  phone text check (phone is null or length(btrim(phone)) <= 40),
  address text check (address is null or length(btrim(address)) <= 240),
  receipt_footer text check (receipt_footer is null or length(btrim(receipt_footer)) <= 240),
  paper_width text not null default '80' check (paper_width in ('58', '80', 'A4')),
  default_language text not null default 'en' check (default_language in ('en', 'fr')),
  unpaid_dispensing text not null default 'warn' check (unpaid_dispensing in ('warn', 'block')),
  room_charge_rule text not null default 'per_night' check (room_charge_rule in ('per_night', 'per_day')),
  expiry_warning_days integer not null default 90 check (expiry_warning_days between 1 and 3650),
  country text not null default 'CM' check (length(btrim(country)) between 2 and 10),
  currency text not null default 'XAF' check (length(btrim(currency)) between 3 and 10),
  time_zone text not null default 'Africa/Douala' check (length(btrim(time_zone)) between 1 and 80),
  payment_methods text[] not null default array['cash', 'mtn_momo', 'orange_money'] check (cardinality(payment_methods) >= 1),
  modules text[] not null default array['cashier', 'patients', 'pharmacy', 'inventory', 'reports', 'settings'] check (
    array['cashier', 'patients', 'reports', 'settings'] <@ modules
    and modules <@ array['cashier', 'patients', 'pharmacy', 'inventory', 'reports', 'settings']
    and (('pharmacy' = any(modules)) = ('inventory' = any(modules)))
  ),
  payment_status text not null default 'active' check (payment_status in ('active', 'grace', 'paused')),
  data_version bigint not null default 1 check (data_version >= 1),
  last_seq bigint not null default 0 check (last_seq >= 0),
  brand_files_seq bigint not null default 0 check (brand_files_seq >= 0),
  brand_files_version integer not null default 0 check (brand_files_version >= 0),
  next_patient_seq bigint not null default 1 check (next_patient_seq >= 1),
  next_visit_seq bigint not null default 1 check (next_visit_seq >= 1),
  next_device_number integer not null default 1 check (next_device_number >= 1),
  created_by uuid,
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index clinics_clinic_id_seq_idx on public.clinics (clinic_id, seq);

-- Staff
create table public.staff (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  full_name text not null check (length(btrim(full_name)) between 1 and 160),
  username text not null check (username ~ '^[a-z0-9][a-z0-9._-]{1,39}$'),
  roles text[] not null check (cardinality(roles) >= 1),
  active boolean not null default true,
  must_change_password boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  seq bigint not null default 0,
  unique (clinic_id, username)
);

create index staff_clinic_id_seq_idx on public.staff (clinic_id, seq);
create index staff_clinic_id_active_idx on public.staff (clinic_id, active);

create or replace function public.validate_staff_roles_exist()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_missing integer;
begin
  if new.roles is null or cardinality(new.roles) = 0 then
    raise exception 'Staff must have at least one role';
  end if;

  select count(*) into v_missing
  from unnest(new.roles) as r(code)
  left join public.roles pr on pr.code = r.code
  where pr.code is null;

  if v_missing > 0 then
    raise exception 'Unknown role in staff.roles';
  end if;

  return new;
end;
$$;

create trigger staff_validate_roles_trg
before insert or update of roles on public.staff
for each row execute function public.validate_staff_roles_exist();

create or replace function public.prevent_removing_last_active_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_other_admins integer;
  v_old_is_active_admin boolean;
  v_new_is_active_admin boolean;
begin
  if current_setting('app.allow_clinic_purge', true) = 'on' then
    return coalesce(new, old);
  end if;

  v_old_is_active_admin := old.active and ('admin' = any(old.roles));
  if not v_old_is_active_admin then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then
    v_new_is_active_admin := false;
  else
    v_new_is_active_admin := new.active and ('admin' = any(new.roles));
  end if;

  if v_old_is_active_admin and not v_new_is_active_admin then
    select count(*) into v_other_admins
    from public.staff s
    where s.clinic_id = old.clinic_id
      and s.id <> old.id
      and s.active = true
      and ('admin' = any(s.roles));

    if v_other_admins = 0 then
      raise exception 'cannot_remove_last_admin';
    end if;
  end if;

  return coalesce(new, old);
end;
$$;

create trigger staff_keep_last_active_admin_trg
before update of active, roles or delete on public.staff
for each row execute function public.prevent_removing_last_active_admin();

-- Devices
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  device_number integer not null check (device_number >= 1),
  label text not null check (length(btrim(label)) between 1 and 80),
  department text not null check (department in ('cashier', 'pharmacy', 'store', 'office')),
  last_seen timestamptz not null default now(),
  created_by uuid references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0,
  unique (clinic_id, device_number)
);

create index devices_clinic_id_seq_idx on public.devices (clinic_id, seq);

-- Patients
create table public.patients (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_number text not null check (length(btrim(patient_number)) between 1 and 32),
  full_name text not null check (length(btrim(full_name)) between 1 and 200),
  phone text check (phone is null or length(btrim(phone)) <= 40),
  sex text not null check (sex in ('male', 'female', 'unknown')),
  birth_date date,
  birth_date_is_estimated boolean not null default false,
  is_unknown_patient boolean not null default false,
  address text check (address is null or length(btrim(address)) <= 240),
  next_of_kin text check (next_of_kin is null or length(btrim(next_of_kin)) <= 200),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0,
  unique (clinic_id, patient_number)
);

create index patients_clinic_id_seq_idx on public.patients (clinic_id, seq);
create index patients_clinic_id_name_idx on public.patients (clinic_id, full_name);
create index patients_clinic_id_phone_idx on public.patients (clinic_id, phone) where phone is not null;

-- Visits
create table public.visits (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid references public.patients(id),
  visit_number text not null check (length(btrim(visit_number)) between 1 and 32),
  opened_at timestamptz not null,
  is_walk_in boolean not null default false,
  buyer_name text check (buyer_name is null or length(btrim(buyer_name)) <= 160),
  is_emergency boolean not null default false,
  admitted_at timestamptz,
  room_charge_rule text check (room_charge_rule is null or room_charge_rule in ('per_night', 'per_day')),
  discharged_at timestamptz,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0,
  unique (clinic_id, visit_number),
  check (is_walk_in or patient_id is not null)
);

create index visits_clinic_id_seq_idx on public.visits (clinic_id, seq);
create index visits_clinic_id_patient_idx on public.visits (clinic_id, patient_id);

-- Services
create table public.services (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 200),
  category text not null check (category in ('consultation', 'lab', 'procedure', 'room', 'other')),
  price integer not null check (price >= 0),
  active boolean not null default true,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index services_clinic_id_seq_idx on public.services (clinic_id, seq);
create index services_clinic_id_active_idx on public.services (clinic_id, active);

-- Products, units, barcodes
create table public.products (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 200),
  strength text check (strength is null or length(btrim(strength)) <= 80),
  form text check (form is null or length(btrim(form)) <= 80),
  category text not null check (length(btrim(category)) between 1 and 80),
  smallest_unit_name text not null check (length(btrim(smallest_unit_name)) between 1 and 50),
  low_stock_level integer not null default 0 check (low_stock_level >= 0),
  active boolean not null default true,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index products_clinic_id_seq_idx on public.products (clinic_id, seq);

create table public.product_units (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  size integer not null check (size >= 1),
  selling_price integer check (selling_price is null or selling_price >= 0),
  active boolean not null default true,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index product_units_clinic_id_seq_idx on public.product_units (clinic_id, seq);
create index product_units_clinic_id_product_idx on public.product_units (clinic_id, product_id);

create table public.product_barcodes (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  unit_id uuid not null references public.product_units(id) on delete cascade,
  code text not null check (length(btrim(code)) between 1 and 48),
  active boolean not null default true,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index product_barcodes_clinic_id_seq_idx on public.product_barcodes (clinic_id, seq);
create unique index product_barcodes_clinic_active_code_uidx
  on public.product_barcodes (clinic_id, code)
  where active = true;

-- Bed stays & bill items
create table public.bed_stays (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  visit_id uuid not null references public.visits(id) on delete cascade,
  room_service_id uuid not null references public.services(id),
  bed_label text not null check (length(btrim(bed_label)) between 1 and 80),
  price_per_night integer not null check (price_per_night >= 0),
  started_at timestamptz not null,
  ended_at timestamptz,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index bed_stays_clinic_id_seq_idx on public.bed_stays (clinic_id, seq);
create index bed_stays_clinic_id_visit_idx on public.bed_stays (clinic_id, visit_id);

create table public.bill_items (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  visit_id uuid not null references public.visits(id) on delete cascade,
  kind text not null check (kind in ('service', 'product', 'room')),
  service_id uuid references public.services(id),
  product_id uuid references public.products(id),
  name text not null check (length(btrim(name)) between 1 and 200),
  unit_name text not null check (length(btrim(unit_name)) between 1 and 60),
  unit_size integer not null default 1 check (unit_size >= 1),
  quantity integer not null check (quantity >= 1),
  unit_price integer check (unit_price is null or unit_price >= 0),
  amount integer check (amount is null or amount >= 0),
  given_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references public.staff(id),
  cancel_reason text check (cancel_reason is null or length(btrim(cancel_reason)) <= 240),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index bill_items_clinic_id_seq_idx on public.bill_items (clinic_id, seq);
create index bill_items_clinic_id_visit_idx on public.bill_items (clinic_id, visit_id);

-- Cash closings & payments
create table public.cash_closings (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  cashier_id uuid not null references public.staff(id),
  device_id uuid not null references public.devices(id),
  closed_at timestamptz not null,
  expected_by_method jsonb not null default '{}'::jsonb,
  counted_cash integer not null check (counted_cash >= 0),
  difference integer not null,
  note text check (note is null or length(btrim(note)) <= 500),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index cash_closings_clinic_id_seq_idx on public.cash_closings (clinic_id, seq);

create table public.payments (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  visit_id uuid not null references public.visits(id) on delete cascade,
  receipt_number text not null check (length(btrim(receipt_number)) between 1 and 40),
  kind text not null check (kind in ('payment', 'deposit', 'refund', 'correction')),
  method text not null check (length(btrim(method)) between 1 and 40),
  amount integer not null check (amount <> 0),
  reference text check (reference is null or length(btrim(reference)) <= 120),
  corrects_payment_id uuid references public.payments(id),
  reason text check (reason is null or length(btrim(reason)) <= 240),
  taken_at timestamptz not null,
  device_id uuid not null references public.devices(id),
  closing_id uuid references public.cash_closings(id),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0,
  unique (clinic_id, receipt_number),
  check ((kind in ('refund', 'correction') and amount < 0) or (kind in ('payment', 'deposit') and amount > 0))
);

create index payments_clinic_id_seq_idx on public.payments (clinic_id, seq);
create index payments_clinic_id_visit_idx on public.payments (clinic_id, visit_id);

create or replace function public.enforce_payment_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('app.allow_clinic_purge', true) = 'on' then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then
    raise exception 'Payments cannot be deleted';
  end if;

  -- Ground rule 3: only closing_id (from null to non-null) and seq may be set later.
  if old.closing_id is not null
     or new.closing_id is null
     or new.id <> old.id
     or new.clinic_id <> old.clinic_id
     or new.visit_id <> old.visit_id
     or new.receipt_number <> old.receipt_number
     or new.kind <> old.kind
     or new.method <> old.method
     or new.amount <> old.amount
     or new.reference is distinct from old.reference
     or new.corrects_payment_id is distinct from old.corrects_payment_id
     or new.reason is distinct from old.reason
     or new.taken_at <> old.taken_at
     or new.device_id <> old.device_id
     or new.created_by <> old.created_by
     or new.created_at <> old.created_at
  then
    raise exception 'Payments are immutable except setting closing_id once';
  end if;

  return new;
end;
$$;

create trigger payments_immutable_trg
before update or delete on public.payments
for each row execute function public.enforce_payment_immutability();

-- Stock tables
create table public.batches (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  batch_number text not null check (length(btrim(batch_number)) between 1 and 80),
  expiry_date date not null,
  unit_cost integer check (unit_cost is null or unit_cost >= 0),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0,
  unique (clinic_id, product_id, batch_number, expiry_date)
);

create index batches_clinic_id_seq_idx on public.batches (clinic_id, seq);

create table public.stock_documents (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  kind text not null check (kind in ('delivery', 'transfer', 'count', 'opening')),
  doc_date date not null,
  supplier text check (supplier is null or length(btrim(supplier)) <= 160),
  supplier_invoice text check (supplier_invoice is null or length(btrim(supplier_invoice)) <= 80),
  location text check (location is null or location in ('store', 'pharmacy')),
  note text check (note is null or length(btrim(note)) <= 500),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index stock_documents_clinic_id_seq_idx on public.stock_documents (clinic_id, seq);

create table public.dispenses (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  visit_id uuid not null references public.visits(id) on delete cascade,
  bill_item_id uuid not null references public.bill_items(id) on delete cascade,
  quantity integer not null check (quantity >= 1),
  kind text not null check (kind in ('dispense', 'return')),
  given_at timestamptz not null,
  reason text check (reason is null or length(btrim(reason)) <= 240),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index dispenses_clinic_id_seq_idx on public.dispenses (clinic_id, seq);

create table public.stock_movements (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  batch_id uuid not null references public.batches(id) on delete cascade,
  location text not null check (location in ('store', 'pharmacy')),
  quantity integer not null check (quantity <> 0),
  kind text not null check (kind in ('delivery', 'transfer', 'dispense', 'return', 'count', 'opening')),
  document_id uuid references public.stock_documents(id),
  dispense_id uuid references public.dispenses(id),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index stock_movements_clinic_id_seq_idx on public.stock_movements (clinic_id, seq);

create or replace function public.enforce_stock_movement_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('app.allow_clinic_purge', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception 'Stock movements cannot be edited or deleted';
end;
$$;

create trigger stock_movements_immutable_trg
before update or delete on public.stock_movements
for each row execute function public.enforce_stock_movement_immutability();

create table public.stock_levels (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  batch_id uuid not null references public.batches(id) on delete cascade,
  location text not null check (location in ('store', 'pharmacy')),
  quantity integer not null default 0,
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0,
  unique (clinic_id, product_id, batch_id, location)
);

create index stock_levels_clinic_id_seq_idx on public.stock_levels (clinic_id, seq);

-- System tables: ops (activity log), issues, app_errors
create table public.ops (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  type text not null check (length(btrim(type)) between 1 and 64),
  content jsonb not null,
  staff_id uuid not null references public.staff(id),
  device_id uuid,
  device_time timestamptz not null,
  received_at timestamptz not null default now(),
  seq bigint not null default 0,
  status text not null check (status in ('ok', 'rejected')),
  reason text,
  result jsonb not null
);

create index ops_clinic_id_received_idx on public.ops (clinic_id, received_at desc);

create table public.issues (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  kind text not null check (kind in ('stock_below_zero', 'dispensed_twice', 'overpaid', 'clock_wrong')),
  record_id uuid not null,
  details jsonb not null default '{}'::jsonb,
  resolved_at timestamptz,
  resolved_by uuid references public.staff(id),
  created_by uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  seq bigint not null default 0
);

create index issues_clinic_id_seq_idx on public.issues (clinic_id, seq);
create unique index issues_open_clock_wrong_per_device_uidx
  on public.issues (clinic_id, record_id)
  where kind = 'clock_wrong' and resolved_at is null;

create table public.app_errors (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  hospital_code text not null check (hospital_code ~ '^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$'),
  device_number integer check (device_number is null or device_number >= 1),
  screen text not null check (length(btrim(screen)) between 1 and 80),
  error_code text not null check (length(btrim(error_code)) between 1 and 80),
  app_version text not null check (length(btrim(app_version)) between 1 and 40),
  occurred_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index app_errors_clinic_id_created_idx on public.app_errors (clinic_id, created_at desc);

-- Public storage bucket for hospital brand files (written only by brand-files Edge Function)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'brand',
  'brand',
  true,
  1048576,
  array['image/png', 'image/jpeg', 'application/json', 'application/manifest+json']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
