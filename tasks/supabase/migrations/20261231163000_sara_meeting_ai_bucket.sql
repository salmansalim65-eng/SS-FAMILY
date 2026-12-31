begin;
do $guard$ begin
  if to_regclass('public.sara_meeting_task_links') is not null or to_regprocedure('public.erp_sara_meeting_task_add(text,text,uuid,uuid,text,date)') is not null then
    raise exception 'Sara Task Hub objects already exist; stop and verify the applied migration instead of overwriting.';
  end if;
  if to_regclass('public.workspaces') is null or to_regclass('public.task_assignees') is null
     or to_regprocedure('public.erp_workspace(text)') is null
     or to_regprocedure('public.erp_user(text)') is null
     or to_regprocedure('public.can_see_task_row(uuid,uuid,uuid)') is null then
    raise exception 'Wrong database or incomplete Task Hub schema; aborting Sara migration.';
  end if;
end $guard$;
-- Real Task Hub task and a distinct, non-login AI identity for approved ERP meeting handoffs.
create table public.sara_meeting_task_links (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source_decision_id uuid not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  task_id uuid unique references public.tasks(id) on delete set null,
  owner_kind text not null default 'sara_ai' check (owner_kind = 'sara_ai'),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key(workspace_id, source_decision_id)
);
alter table public.sara_meeting_task_links enable row level security;
revoke all on public.sara_meeting_task_links from public, anon, authenticated;
grant select on public.sara_meeting_task_links to authenticated;
create policy sara_meeting_task_read on public.sara_meeting_task_links for select to authenticated
  using (task_id is not null and exists (
    select 1 from public.tasks t where t.id = task_id and public.can_see_task_row(t.project_id, t.created_by, t.id)
  ));

-- Only the existing ERP service key and a real member of its workspace can publish.
-- Retries are idempotent across concurrent calls, and deletion never silently recreates a task.
create function public.erp_sara_meeting_task_add(
  p_key text, p_email text, p_project uuid, p_source_decision uuid, p_title text, p_due date
) returns uuid language plpgsql volatile security definer set search_path=public,pg_temp as $$
declare
  v_ws uuid := public.erp_workspace(p_key);
  v_me uuid := public.erp_user(p_email);
  v_claims text := current_setting('request.jwt.claims', true);
  v_link public.sara_meeting_task_links;
  v_bucket uuid;
  v_id uuid;
begin
  if v_me is null or p_source_decision is null or nullif(trim(p_title),'') is null then
    raise exception 'A member, decision ID and title are required.';
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id=v_ws and user_id=v_me and role <> 'guest')
    or not exists (select 1 from public.projects where id=p_project and workspace_id=v_ws and not archived) then
    raise exception 'Project not found.';
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_me,'role','authenticated')::text,true);
  begin
    if not public.can_see_project(p_project) then raise exception 'Project not found.'; end if;
    perform pg_advisory_xact_lock(hashtext('sara_meeting_task:' || v_ws::text),hashtext(p_source_decision::text));
    select * into v_link from public.sara_meeting_task_links where workspace_id=v_ws and source_decision_id=p_source_decision;
    if found then
      if v_link.project_id <> p_project or v_link.task_id is null then
        raise exception 'This decision was already published elsewhere or its task was deleted; review manually.';
      end if;
      if not exists (select 1 from public.tasks t where t.id=v_link.task_id and t.project_id=p_project) then
        raise exception 'The linked task was moved; review manually.';
      end if;
      v_id := v_link.task_id;
    else
      -- Serialize bucket creation across distinct decisions in this project.
      perform pg_advisory_xact_lock(hashtext('sara_meeting_bucket'),hashtext(p_project::text));
      select id into v_bucket from public.buckets where project_id=p_project and name='Sara (AI)' order by position,id limit 1;
      if v_bucket is null then
        insert into public.buckets(project_id,name,position)
        values(p_project,'Sara (AI)',coalesce((select max(position)+1 from public.buckets where project_id=p_project),1))
        returning id into v_bucket;
      end if;
      insert into public.tasks(project_id,bucket_id,title,due_date,created_by,position,notes)
      values(p_project,v_bucket,left(trim(p_title),300),p_due,v_me,extract(epoch from now()),
        'Sara (AI) handoff from an approved ERP meeting; pending execution and not automatically completed.')
      returning id into v_id;
      insert into public.sara_meeting_task_links(workspace_id,source_decision_id,project_id,task_id,created_by)
      values(v_ws,p_source_decision,p_project,v_id,v_me);
      -- No human task_assignees row and no user/invitation for Sara.
    end if;
  exception when others then
    perform set_config('request.jwt.claims',coalesce(v_claims,''),true);
    raise;
  end;
  perform set_config('request.jwt.claims',coalesce(v_claims,''),true);
  return v_id;
end;
$$;
revoke all on function public.erp_sara_meeting_task_add(text,text,uuid,uuid,text,date) from public;
grant execute on function public.erp_sara_meeting_task_add(text,text,uuid,uuid,text,date) to anon,authenticated;

commit;
