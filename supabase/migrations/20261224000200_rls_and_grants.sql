-- Stage 2 Part 1: RLS, grants, active-staff guards, realtime channel RLS, storage RLS

-- Revoke direct write access and anon access everywhere in public
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon;

alter default privileges in schema public revoke all on tables from public, anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon;

-- Caller helpers (SECURITY DEFINER with empty search_path, checking auth.uid() and staff.active)
create or replace function public.current_active_staff_clinic_id()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_clinic_id uuid;
  v_active boolean;
  v_must_change boolean;
begin
  v_uid := auth.uid();
  if v_uid is null then
    return null;
  end if;

  select s.clinic_id, s.active, s.must_change_password
  into v_clinic_id, v_active, v_must_change
  from public.staff s
  where s.user_id = v_uid;

  if not found or not v_active then
    return null;
  end if;

  if v_must_change then
    raise exception 'password_change_required' using errcode = '42501';
  end if;

  return v_clinic_id;
end;
$$;

revoke all on function public.current_active_staff_clinic_id() from public, anon;
grant execute on function public.current_active_staff_clinic_id() to authenticated;

create or replace function public.current_staff_has_action(p_action text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_allowed boolean := false;
begin
  v_uid := auth.uid();
  if v_uid is null or p_action is null then
    return false;
  end if;

  select exists (
    select 1
    from public.staff s
    join public.role_permissions rp on rp.role_code = any(s.roles)
    where s.user_id = v_uid
      and s.active = true
      and s.must_change_password = false
      and rp.action = p_action
  ) into v_allowed;

  return coalesce(v_allowed, false);
end;
$$;

revoke all on function public.current_staff_has_action(text) from public, anon;
grant execute on function public.current_staff_has_action(text) to authenticated;

-- Enable RLS on every table in public
alter table public.roles enable row level security;
alter table public.role_permissions enable row level security;
alter table public.clinics enable row level security;
alter table public.staff enable row level security;
alter table public.devices enable row level security;
alter table public.patients enable row level security;
alter table public.visits enable row level security;
alter table public.services enable row level security;
alter table public.products enable row level security;
alter table public.product_units enable row level security;
alter table public.product_barcodes enable row level security;
alter table public.bed_stays enable row level security;
alter table public.bill_items enable row level security;
alter table public.cash_closings enable row level security;
alter table public.payments enable row level security;
alter table public.batches enable row level security;
alter table public.stock_documents enable row level security;
alter table public.dispenses enable row level security;
alter table public.stock_movements enable row level security;
alter table public.stock_levels enable row level security;
alter table public.ops enable row level security;
alter table public.issues enable row level security;
alter table public.app_errors enable row level security;

-- Authenticated SELECT grants only (never INSERT/UPDATE/DELETE)
grant select on
  public.roles,
  public.role_permissions,
  public.clinics,
  public.staff,
  public.devices,
  public.patients,
  public.visits,
  public.services,
  public.products,
  public.product_units,
  public.product_barcodes,
  public.bed_stays,
  public.bill_items,
  public.cash_closings,
  public.payments,
  public.batches,
  public.stock_documents,
  public.dispenses,
  public.stock_movements,
  public.stock_levels,
  public.ops,
  public.issues
to authenticated;

-- app_errors: nobody in anon or authenticated can read or write directly
revoke all on public.app_errors from public, anon, authenticated;

-- Role tables readable only by active authenticated staff
create policy "Active staff can read roles"
on public.roles for select to authenticated
using (public.current_active_staff_clinic_id() is not null);

create policy "Active staff can read role permissions"
on public.role_permissions for select to authenticated
using (public.current_active_staff_clinic_id() is not null);

-- Clinic-isolated read policies for active staff
create policy "Active staff read own clinic"
on public.clinics for select to authenticated
using (id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic staff"
on public.staff for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic devices"
on public.devices for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic patients"
on public.patients for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic visits"
on public.visits for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic services"
on public.services for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic products"
on public.products for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic product units"
on public.product_units for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic product barcodes"
on public.product_barcodes for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic bed stays"
on public.bed_stays for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic bill items"
on public.bill_items for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic cash closings"
on public.cash_closings for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic payments"
on public.payments for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic batches"
on public.batches for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic stock documents"
on public.stock_documents for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic dispenses"
on public.dispenses for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic stock movements"
on public.stock_movements for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic stock levels"
on public.stock_levels for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

create policy "Active staff read own clinic issues"
on public.issues for select to authenticated
using (clinic_id = public.current_active_staff_clinic_id());

-- ops activity log: only active Viewers and Admins of that clinic
create policy "Viewers and Admins read own clinic ops log"
on public.ops for select to authenticated
using (
  clinic_id = public.current_active_staff_clinic_id()
  and public.current_staff_has_action('ops.read')
);

-- Realtime private channels: only active staff of that clinic can receive; no browser can send
create policy "Active staff listen on own clinic broadcast channel"
on realtime.messages for select to authenticated
using (
  realtime.topic() = ('clinic:' || public.current_active_staff_clinic_id()::text)
);

-- Public brand bucket read policy (no browser write allowed; uploads happen via brand-files function)
create policy "Public read access for hospital brand files"
on storage.objects for select to public
using (bucket_id = 'brand');
