-- Next build #27: lock down _mask_phone_number and add explicit deny policy on payment_requests
revoke all on function public._mask_phone_number(text) from public, anon, authenticated;

drop policy if exists payment_requests_deny_direct_access on public.payment_requests;
create policy payment_requests_deny_direct_access
  on public.payment_requests
  for all
  to authenticated
  using (false)
  with check (false);
