-- Next build #5: treasurer role (identical rights to accountant) and clinics.cash_handover_receiver

alter table public.clinics
  add column if not exists cash_handover_receiver text not null default 'both'
  check (cash_handover_receiver in ('accountant', 'treasurer', 'both'));

insert into public.roles (code, name, description)
values (
  'treasurer',
  'Treasurer',
  'Sees the reports and confirms the cash received.'
)
on conflict (code) do nothing;

insert into public.role_permissions (role_code, action)
select 'treasurer', action
from public.role_permissions
where role_code = 'accountant'
on conflict do nothing;

create or replace function public.op_clinic_save(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_logo text;
  v_prev_enabled boolean;
  v_next_enabled boolean;
  v_prev_from timestamptz;
  v_prev_receiver text;
  v_next_receiver text;
begin
  perform public._assert_json_keys(p_payload, array[
    'name', 'short_name', 'logo', 'main_colour', 'phone', 'address',
    'receipt_footer', 'paper_width', 'default_language',
    'unpaid_dispensing', 'room_charge_rule', 'expiry_warning_days',
    'cash_handover_enabled', 'cash_handover_receiver'
  ]);

  if p_payload ? 'logo' and jsonb_typeof(p_payload->'logo') <> 'null' then
    v_logo := p_payload->>'logo';
    if v_logo !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' or length(v_logo) > 72000 then
      raise exception 'invalid_content';
    end if;
  else
    v_logo := null;
  end if;

  select cash_handover_enabled, cash_handover_from, cash_handover_receiver
  into v_prev_enabled, v_prev_from, v_prev_receiver
  from public.clinics
  where id = p_clinic_id;

  v_next_enabled := case
    when p_payload ? 'cash_handover_enabled' then coalesce((p_payload->>'cash_handover_enabled')::boolean, v_prev_enabled)
    else v_prev_enabled
  end;

  v_next_receiver := case
    when p_payload ? 'cash_handover_receiver' then btrim(coalesce(p_payload->>'cash_handover_receiver', v_prev_receiver))
    else v_prev_receiver
  end;
  if v_next_receiver not in ('accountant', 'treasurer', 'both') then
    raise exception 'invalid_content';
  end if;

  update public.clinics
  set name = btrim(coalesce(p_payload->>'name', '')),
      short_name = btrim(coalesce(p_payload->>'short_name', '')),
      logo = case when p_payload ? 'logo' then v_logo else logo end,
      main_colour = btrim(coalesce(p_payload->>'main_colour', '')),
      phone = case when p_payload ? 'phone' then nullif(btrim(p_payload->>'phone'), '') else phone end,
      address = case when p_payload ? 'address' then nullif(btrim(p_payload->>'address'), '') else address end,
      receipt_footer = case when p_payload ? 'receipt_footer' then nullif(btrim(p_payload->>'receipt_footer'), '') else receipt_footer end,
      paper_width = btrim(coalesce(p_payload->>'paper_width', '')),
      default_language = btrim(coalesce(p_payload->>'default_language', '')),
      unpaid_dispensing = btrim(coalesce(p_payload->>'unpaid_dispensing', '')),
      room_charge_rule = btrim(coalesce(p_payload->>'room_charge_rule', '')),
      expiry_warning_days = (p_payload->>'expiry_warning_days')::integer,
      cash_handover_enabled = v_next_enabled,
      cash_handover_receiver = v_next_receiver,
      cash_handover_from = case
        when v_next_enabled and not v_prev_enabled then now()
        else v_prev_from
      end,
      seq = p_seq
  where id = p_clinic_id;
end;
$$;

revoke all on function public.op_clinic_save(uuid, uuid, bigint, jsonb) from public, anon, authenticated;
