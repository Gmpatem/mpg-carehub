-- Last Round Item 1: allow clinic purge in immutability triggers,
-- remove all clinic_id tables cleanly in mpg_remove_sample_clinic,
-- and protect mpg_cleanup_failed_hospital_setup.

-- 1. Allow purge (app.allow_clinic_purge = 'on') in the 3 new immutability triggers
create or replace function public.enforce_pharmacy_shift_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('app.allow_clinic_purge', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception 'immutable_record';
end;
$$;
revoke all on function public.enforce_pharmacy_shift_immutability() from public, anon, authenticated;

create or replace function public.enforce_stock_count_line_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('app.allow_clinic_purge', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception 'immutable_record';
end;
$$;
revoke all on function public.enforce_stock_count_line_immutability() from public, anon, authenticated;

create or replace function public.enforce_stock_check_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('app.allow_clinic_purge', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception 'immutable_record';
end;
$$;
revoke all on function public.enforce_stock_check_immutability() from public, anon, authenticated;

-- 2. Harden mpg_cleanup_failed_hospital_setup against partial clinical/stock rows
create or replace function public.mpg_cleanup_failed_hospital_setup(
  p_clinic_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_service_caller();

  if exists (select 1 from public.patients where clinic_id = p_clinic_id)
     or exists (select 1 from public.visits where clinic_id = p_clinic_id)
     or exists (select 1 from public.payments where clinic_id = p_clinic_id)
     or exists (select 1 from public.payment_requests where clinic_id = p_clinic_id)
     or exists (select 1 from public.stock_documents where clinic_id = p_clinic_id)
     or exists (select 1 from public.pharmacy_shifts where clinic_id = p_clinic_id)
     or exists (select 1 from public.stock_checks where clinic_id = p_clinic_id)
  then
    raise exception 'cannot_cleanup_hospital_with_clinical_data';
  end if;

  perform set_config('app.allow_clinic_purge', 'on', true);

  delete from public.app_errors where clinic_id = p_clinic_id;
  delete from public.issues where clinic_id = p_clinic_id;
  delete from public.ops where clinic_id = p_clinic_id;
  delete from public.devices where clinic_id = p_clinic_id;
  delete from public.staff where clinic_id = p_clinic_id;
  delete from public.clinics where id = p_clinic_id;
end;
$$;

revoke all on function public.mpg_cleanup_failed_hospital_setup(uuid) from public, anon, authenticated;
grant execute on function public.mpg_cleanup_failed_hospital_setup(uuid) to service_role;

-- 3. Update mpg_remove_sample_clinic to delete every table with clinic_id in FK-safe order
create or replace function public.mpg_remove_sample_clinic(p_clinic_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clinic_id uuid;
  v_is_sample boolean;
begin
  select id, is_sample into v_clinic_id, v_is_sample
  from public.clinics
  where code = p_clinic_code;

  if not found then
    return;
  end if;

  if not v_is_sample then
    raise exception 'cannot_delete_non_sample_clinic';
  end if;

  perform set_config('app.allow_clinic_purge', 'on', true);

  -- Break mutual FK cycle between payment_requests and payments
  update public.payment_requests set payment_id = null where clinic_id = v_clinic_id;
  update public.payments set payment_request_id = null where clinic_id = v_clinic_id;

  delete from public.stock_checks where clinic_id = v_clinic_id;
  delete from public.stock_count_lines where clinic_id = v_clinic_id;
  delete from public.pharmacy_shifts where clinic_id = v_clinic_id;
  delete from public.stock_requests where clinic_id = v_clinic_id;
  delete from public.cash_handovers where clinic_id = v_clinic_id;
  delete from public.stock_movements where clinic_id = v_clinic_id;
  delete from public.stock_levels where clinic_id = v_clinic_id;
  delete from public.dispenses where clinic_id = v_clinic_id;
  delete from public.stock_documents where clinic_id = v_clinic_id;
  delete from public.batches where clinic_id = v_clinic_id;
  delete from public.payment_requests where clinic_id = v_clinic_id;
  delete from public.payments where clinic_id = v_clinic_id;
  delete from public.cash_closings where clinic_id = v_clinic_id;
  delete from public.bill_items where clinic_id = v_clinic_id;
  delete from public.bed_stays where clinic_id = v_clinic_id;
  delete from public.product_barcodes where clinic_id = v_clinic_id;
  delete from public.product_units where clinic_id = v_clinic_id;
  delete from public.products where clinic_id = v_clinic_id;
  delete from public.services where clinic_id = v_clinic_id;
  delete from public.visits where clinic_id = v_clinic_id;
  delete from public.patients where clinic_id = v_clinic_id;
  delete from public.devices where clinic_id = v_clinic_id;
  delete from public.issues where clinic_id = v_clinic_id;
  delete from public.ops where clinic_id = v_clinic_id;
  delete from public.app_errors where clinic_id = v_clinic_id;
  delete from public.staff where clinic_id = v_clinic_id;
  delete from public.clinics where id = v_clinic_id;
end;
$$;

revoke all on function public.mpg_remove_sample_clinic(text) from public, anon, authenticated;
grant execute on function public.mpg_remove_sample_clinic(text) to service_role;
