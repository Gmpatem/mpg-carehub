-- Service-role-only helper to inspect the Postgres index query plan for pull_changes on 20,000 patients
create or replace function public.mpg_explain_patient_pull_plan(
  p_clinic_id uuid,
  p_since_seq bigint default 0
)
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_service_caller();

  return query execute
    'explain (analyze, buffers)
     select ''patients''::text as tbl, t.seq, to_jsonb(t)
     from public.patients t
     where t.clinic_id = $1 and t.seq > $2
     order by t.seq asc
     limit 1001'
  using p_clinic_id, p_since_seq;
end;
$$;

revoke all on function public.mpg_explain_patient_pull_plan(uuid, bigint) from public, anon, authenticated;
grant execute on function public.mpg_explain_patient_pull_plan(uuid, bigint) to service_role;
