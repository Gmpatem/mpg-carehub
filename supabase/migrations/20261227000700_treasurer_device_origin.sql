-- Originating computers for newly recorded dispensing and stock work.
-- Historical records remain NULL: a person's department is not evidence of a device.
alter table public.dispenses add column if not exists device_id uuid references public.devices(id);
alter table public.stock_documents add column if not exists device_id uuid references public.devices(id);
alter table public.stock_requests add column if not exists device_id uuid references public.devices(id);

create or replace function public.stamp_operational_device()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Only push_ops can write successful ops for authenticated staff; it already
  -- validates the device, hospital, actor and permissions. The same op sequence
  -- identifies its writes inside the existing transaction.
  if new.status <> 'ok' or new.device_id is null then return new; end if;
  if new.type in ('dispense.record', 'dispense.return') then
    update public.dispenses set device_id = new.device_id
    where clinic_id = new.clinic_id and seq = new.seq and device_id is null;
  end if;
  if new.type in ('stock.receive', 'stock.fix_delivery', 'stock.transfer', 'stock.count', 'stock.give', 'stock.remove', 'stock.opening') then
    update public.stock_documents set device_id = new.device_id
    where clinic_id = new.clinic_id and seq = new.seq and device_id is null;
  end if;
  if new.type = 'stock.request' then
    update public.stock_requests set device_id = new.device_id
    where clinic_id = new.clinic_id and seq = new.seq and device_id is null;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_operational_device() from public, anon, authenticated;
create trigger ops_operational_device after insert on public.ops
for each row execute function public.stamp_operational_device();
