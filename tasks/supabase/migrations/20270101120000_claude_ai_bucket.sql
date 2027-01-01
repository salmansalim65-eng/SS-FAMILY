-- Claude (AI), as Sara (AI) (owner, 01/01/2027): "as Sara has her tasks, Claude should too; its bucket first,
-- then Sara's, then the rest". Claude (the ERP's developer assistant) picks up the tasks in a project's
-- "Claude (AI)" bucket every morning; it is not a person: no user, no invitation, no task_assignees row.
--  * sara_meeting_task_links also keeps the ERP meeting decisions given to Claude (owner_kind 'claude_ai').
--  * erp_claude_task_add(key, email, project, title, due, source_decision): a task in the project's Claude (AI)
--    bucket, made first in the project when missing; from an approved ERP meeting (a decision, once) or from the
--    ERP's Task Hub quick add (no decision).
--  * In each project with both, Claude (AI) is put first and Sara (AI) second; the other buckets keep their order.

alter table public.sara_meeting_task_links drop constraint if exists sara_meeting_task_links_owner_kind_check;
alter table public.sara_meeting_task_links add constraint sara_meeting_task_links_owner_kind_check
  check (owner_kind in ('sara_ai', 'claude_ai'));

-- the project's Claude (AI) bucket, made first when missing; Sara (AI) right after it
create or replace function public.claude_ai_bucket(p_project uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_bucket uuid;
  v_sara uuid;
begin
  perform pg_advisory_xact_lock(hashtext('claude_ai_bucket'), hashtext(p_project::text));
  select id into v_bucket from public.buckets where project_id = p_project and name = 'Claude (AI)' order by position, id limit 1;
  if v_bucket is null then
    insert into public.buckets (project_id, name, position)
    values (p_project, 'Claude (AI)', coalesce((select min(position) - 1 from public.buckets where project_id = p_project), 1))
    returning id into v_bucket;
  end if;
  select id into v_sara from public.buckets where project_id = p_project and name = 'Sara (AI)' order by position, id limit 1;
  -- Claude first, Sara second, the rest after them in their order
  with ordered as (
    select b.id, row_number() over (
      order by case when b.id = v_bucket then 0 when b.id = v_sara then 1 else 2 end, b.position, b.id) as n
    from public.buckets b where b.project_id = p_project
  )
  update public.buckets b set position = o.n from ordered o where o.id = b.id and b.position is distinct from o.n;
  return v_bucket;
end;
$$;
revoke execute on function public.claude_ai_bucket(uuid) from public, anon, authenticated;

create or replace function public.erp_claude_task_add(p_key text, p_email text, p_project uuid, p_title text,
                                                      p_due date, p_source_decision uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ws uuid := public.erp_workspace(p_key);
  v_me uuid := public.erp_user(p_email);
  v_claims text := current_setting('request.jwt.claims', true);
  v_link public.sara_meeting_task_links;
  v_bucket uuid;
  v_id uuid;
begin
  if v_me is null or nullif(trim(p_title), '') is null then
    raise exception 'A member and a title are required.';
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id = v_ws and user_id = v_me and role <> 'guest')
     or not exists (select 1 from public.projects where id = p_project and workspace_id = v_ws and not archived) then
    raise exception 'Project not found.';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_me, 'role', 'authenticated')::text, true);
  begin
    if not public.can_see_project(p_project) then raise exception 'Project not found.'; end if;
    if p_source_decision is not null then
      perform pg_advisory_xact_lock(hashtext('claude_meeting_task:' || v_ws::text), hashtext(p_source_decision::text));
      select * into v_link from public.sara_meeting_task_links where workspace_id = v_ws and source_decision_id = p_source_decision;
      if found then
        if v_link.project_id <> p_project or v_link.task_id is null then
          raise exception 'This decision was already published elsewhere or its task was deleted; review manually.';
        end if;
        v_id := v_link.task_id;
      end if;
    end if;
    if v_id is null then
      v_bucket := public.claude_ai_bucket(p_project);
      insert into public.tasks (project_id, bucket_id, title, due_date, created_by, position, notes)
      values (p_project, v_bucket, left(trim(p_title), 300), p_due, v_me, extract(epoch from now()),
              'Claude (AI) task: Claude picks it up each morning and reports back; not completed automatically.')
      returning id into v_id;
      if p_source_decision is not null then
        insert into public.sara_meeting_task_links (workspace_id, source_decision_id, project_id, task_id, created_by, owner_kind)
        values (v_ws, p_source_decision, p_project, v_id, v_me, 'claude_ai');
      end if;
    end if;
  exception when others then
    perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    raise;
  end;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  return v_id;
end;
$$;
revoke execute on function public.erp_claude_task_add(text, text, uuid, text, date, uuid) from public;
grant execute on function public.erp_claude_task_add(text, text, uuid, text, date, uuid) to anon, authenticated;

-- every project that has a Sara (AI) bucket gets its Claude (AI) bucket first, now
do $$
declare p uuid;
begin
  for p in select distinct project_id from public.buckets where name = 'Sara (AI)' loop
    perform public.claude_ai_bucket(p);
  end loop;
end $$;

-- the project's Claude (AI) bucket, for a member: the ERP's task panel (key + email) and the app (signed in)
create or replace function public.erp_claude_bucket(p_key text, p_email text, p_project uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ws uuid := public.erp_workspace(p_key);
  v_me uuid := public.erp_user(p_email);
  v_claims text := current_setting('request.jwt.claims', true);
  v_ok boolean;
begin
  if v_me is null
     or not exists (select 1 from public.workspace_members where workspace_id = v_ws and user_id = v_me and role <> 'guest')
     or not exists (select 1 from public.projects where id = p_project and workspace_id = v_ws and not archived) then
    raise exception 'Project not found.';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_me, 'role', 'authenticated')::text, true);
  v_ok := public.can_see_project(p_project);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  if not v_ok then raise exception 'Project not found.'; end if;
  return public.claude_ai_bucket(p_project);
end;
$$;
revoke execute on function public.erp_claude_bucket(text, text, uuid) from public;
grant execute on function public.erp_claude_bucket(text, text, uuid) to anon, authenticated;

create or replace function public.claude_bucket(p_project uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.can_see_project(p_project)
     or not exists (select 1 from public.projects p join public.workspace_members m on m.workspace_id = p.workspace_id
                    where p.id = p_project and not p.archived and m.user_id = auth.uid() and m.role <> 'guest') then
    raise exception 'Project not found.';
  end if;
  return public.claude_ai_bucket(p_project);
end;
$$;
revoke execute on function public.claude_bucket(uuid) from public, anon;
grant execute on function public.claude_bucket(uuid) to authenticated;
