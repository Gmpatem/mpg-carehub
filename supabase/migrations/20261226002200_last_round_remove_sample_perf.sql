-- Last round: speed up mpg_remove_sample_clinic on 364k-row sample hospitals.
-- 1. Add partial FK indexes on self-referencing columns without leading clinic_id
--    so Postgres does not fall back to O(N^2) sequential scans on bulk delete.
-- 2. Avoid rewriting all payments/payment_requests when breaking the mutual FK cycle.
-- 3. Give the purge function a 120s statement timeout.

create index if not exists bill_items_takes_back_fk_idx
  on public.bill_items (takes_back_item_id)
  where takes_back_item_id is not null;

create index if not exists payments_corrects_fk_idx
  on public.payments (corrects_payment_id)
  where corrects_payment_id is not null;

create index if not exists bill_items_visit_id_fk_idx
  on public.bill_items (visit_id);

create index if not exists payments_visit_id_fk_idx
  on public.payments (visit_id);

create index if not exists dispenses_bill_item_id_fk_idx
  on public.dispenses (bill_item_id);

create index if not exists dispenses_visit_id_fk_idx
  on public.dispenses (visit_id);

create index if not exists bed_stays_visit_id_fk_idx
  on public.bed_stays (visit_id);

create index if not exists payment_requests_visit_id_fk_idx
  on public.payment_requests (visit_id);

create index if not exists visits_patient_id_fk_idx
  on public.visits (patient_id);

create or replace function public.mpg_remove_sample_clinic(p_clinic_code text)
returns void
language plpgsql
security definer
set search_path = ''
set statement_timeout = '120s'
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

  -- Break mutual FK cycle between payment_requests and payments without touching unrelated rows
  update public.payment_requests
  set payment_id = null
  where clinic_id = v_clinic_id
    and payment_id is not null;

  update public.payments
  set payment_request_id = null
  where clinic_id = v_clinic_id
    and payment_request_id is not null;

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
