-- Service-role-only helper to inspect the exact query plans of every table branch inside pull_changes

drop function if exists public.mpg_explain_patient_pull_plan(uuid, bigint);

create or replace function public.mpg_explain_pull_plans(
  p_clinic_id uuid,
  p_since_seq bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tables text[] := array[
    'clinics', 'staff', 'devices', 'patients', 'visits', 'services',
    'products', 'product_units', 'product_barcodes', 'bed_stays',
    'bill_items', 'cash_closings', 'payments', 'batches',
    'stock_documents', 'dispenses', 'stock_movements', 'stock_levels', 'issues'
  ];
  v_tbl text;
  v_lines text[];
  v_line text;
  v_result jsonb := '{}'::jsonb;
begin
  perform public._require_service_caller();

  foreach v_tbl in array v_tables loop
    v_lines := array[]::text[];
    for v_line in execute format(
      'explain (analyze, buffers)
       select %L::text as tbl, t.seq, to_jsonb(t)
       from public.%I t
       where t.clinic_id = $1 and t.seq > $2
       order by t.seq asc
       limit 1001',
      v_tbl,
      v_tbl
    ) using p_clinic_id, p_since_seq loop
      v_lines := v_lines || v_line;
    end loop;

    v_result := v_result || jsonb_build_object(v_tbl, array_to_string(v_lines, E'\n'));
  end loop;

  return v_result;
end;
$$;

revoke all on function public.mpg_explain_pull_plans(uuid, bigint) from public, anon, authenticated;
grant execute on function public.mpg_explain_pull_plans(uuid, bigint) to service_role;
