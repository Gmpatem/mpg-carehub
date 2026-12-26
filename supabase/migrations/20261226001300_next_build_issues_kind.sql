-- Next build #15: allow transfer_confirmed_twice in issues.kind
alter table public.issues
  drop constraint if exists issues_kind_check,
  add constraint issues_kind_check check (
    kind in (
      'overpaid',
      'dispensed_twice',
      'stock_below_zero',
      'payment_changed_twice',
      'clock_wrong',
      'cash_confirmed_twice',
      'transfer_confirmed_twice'
    )
  );
