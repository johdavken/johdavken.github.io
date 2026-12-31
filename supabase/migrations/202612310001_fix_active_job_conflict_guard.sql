begin;

-- Fixes the conflict step added by 202608250001_active_job_conflict_circuit_breaker.sql.
--
-- update_active_job returns a column named workspace_id, so inside its body
-- "on conflict (workspace_id, user_id)" could mean the table's column or the
-- function's own output, and Postgres refuses to guess (42702, "column
-- reference is ambiguous"). The statement only runs when a save is stale, so
-- every ordinary save worked and every real two-device conflict failed with
-- that error instead of returning the winning row. The error also rolled the
-- guard row back, which left admin_list_conflict_storms() nothing to read.
--
-- Naming the constraint removes the ambiguity, exactly as
-- 202607310003_fix_join_workspace.sql did for join_workspace. That one line is
-- the only change; the rest of the function is 202608250001 verbatim.
--
-- Undo: run the "create or replace function public.update_active_job" statement
-- from 202608250001 again. No table or data is changed here.
create or replace function public.update_active_job(
  p_workspace_id uuid,
  p_payload jsonb,
  p_expected_revision bigint,
  p_operation_id uuid
)
returns table (
  workspace_id uuid,
  payload jsonb,
  revision bigint,
  operation_id uuid,
  updated_at timestamptz,
  updated_by uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := private.assert_authenticated();
  v_blocked_until timestamptz;
begin
  if not private.current_user_is_member(p_workspace_id) then
    raise exception using errcode = '42501', message = 'workspace_access_denied';
  end if;
  perform private.assert_active_job_payload(p_payload);

  return query
  select a.workspace_id, a.payload, a.revision, a.last_operation_id, a.updated_at, a.updated_by
  from public.active_jobs a
  where a.workspace_id = p_workspace_id and a.last_operation_id = p_operation_id;
  if found then return; end if;

  return query
  select a.workspace_id, a.payload, a.revision, a.last_operation_id, a.updated_at, a.updated_by
  from public.active_jobs a
  where a.workspace_id = p_workspace_id
    and a.payload = p_payload;
  if found then return; end if;

  return query
  update public.active_jobs a
  set payload = p_payload,
      revision = a.revision + 1,
      last_operation_id = p_operation_id,
      updated_at = now(),
      updated_by = v_user_id
  where a.workspace_id = p_workspace_id and a.revision = p_expected_revision
  returning a.workspace_id, a.payload, a.revision, a.last_operation_id, a.updated_at, a.updated_by;
  if found then return; end if;

  insert into private.active_job_conflict_guards as guard (
    workspace_id, user_id, window_started_at, conflict_count, blocked_until, updated_at
  )
  values (p_workspace_id, v_user_id, now(), 1, null, now())
  on conflict on constraint active_job_conflict_guards_pkey do update
  set window_started_at = case
        when guard.window_started_at <= now() - interval '10 seconds' then now()
        else guard.window_started_at
      end,
      conflict_count = case
        when guard.window_started_at <= now() - interval '10 seconds' then 1
        else guard.conflict_count + 1
      end,
      blocked_until = case
        when guard.window_started_at <= now() - interval '10 seconds' then null
        when guard.conflict_count + 1 >= 12 then greatest(coalesce(guard.blocked_until, now()), now() + interval '60 seconds')
        else guard.blocked_until
      end,
      updated_at = now()
  returning blocked_until into v_blocked_until;

  -- A caller that ignores the authoritative response cannot consume a whole
  -- database connection at hundreds of requests per second after tripping
  -- the guard.  Current clients resolve on the first returned conflict, so
  -- they never reach this path.
  if v_blocked_until > now() then
    perform pg_sleep(0.25);
  end if;

  return query
  select a.workspace_id, a.payload, a.revision, a.last_operation_id, a.updated_at, a.updated_by
  from public.active_jobs a
  where a.workspace_id = p_workspace_id;
end;
$$;

grant execute on function public.update_active_job(uuid,jsonb,bigint,uuid) to authenticated;

commit;
