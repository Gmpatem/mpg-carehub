-- A completed walk-in sale stays closed to additions after a refund or correction.
create or replace function public.op_bill_add_items(
  p_clinic_id uuid,
  p_staff_id uuid,
  p_seq bigint,
  p_payload jsonb,
  p_created_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visit_id uuid;
  v_items jsonb;
  v_visit public.visits%rowtype;
  v_has_cashier boolean;
begin
  perform public._assert_json_keys(p_payload, array[
    'visit_id', 'items'
  ]);

  v_visit_id := (p_payload->>'visit_id')::uuid;
  v_items := p_payload->'items';

  if v_visit_id is null
     or v_items is null
     or jsonb_typeof(v_items) <> 'array'
     or jsonb_array_length(v_items) = 0
     or jsonb_array_length(v_items) > 100
  then
    raise exception 'invalid_content';
  end if;

  select exists (
    select 1 from public.staff s
    where s.id = p_staff_id
      and 'cashier' = any(s.roles)
  ) into v_has_cashier;

  if not v_has_cashier then
    if exists (
      select 1
      from jsonb_array_elements(v_items) as elem
      where coalesce(elem->>'kind', '') <> 'product'
    ) then
      raise exception 'products_only_for_pharmacist';
    end if;
  end if;

  select * into v_visit
  from public.visits v
  where v.id = v_visit_id;

  if not found then
    raise exception 'visit_not_found';
  end if;
  if v_visit.clinic_id <> p_clinic_id then
    raise exception 'clinic_conflict';
  end if;

  if v_visit.is_walk_in and exists (
    select 1 from public.payments p
    where p.clinic_id = p_clinic_id and p.visit_id = v_visit_id
      and p.kind in ('payment', 'deposit') and p.amount > 0
  ) then
    raise exception 'walk_in_sale_closed';
  end if;

  perform public._insert_bill_items(p_clinic_id, p_staff_id, p_seq, v_visit, v_items, p_created_at);
end;
$$;

revoke all on function public.op_bill_add_items(uuid, uuid, bigint, jsonb, timestamptz) from public, anon, authenticated;


-- Keep push_ops' explicit safe-reason allowlist in step with the new rule.
do $$
declare
  v_definition text;
begin
  select pg_get_functiondef('public.push_ops(text,jsonb,timestamptz)'::regprocedure) into v_definition;
  if position('''bill_has_payments'',' in v_definition) = 0 then
    raise exception 'push_ops_reason_marker_missing';
  end if;
  execute replace(v_definition, '''bill_has_payments'',', '''bill_has_payments'', ''walk_in_sale_closed'',');
end;
$$;
