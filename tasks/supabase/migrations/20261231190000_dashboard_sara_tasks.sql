begin;
do $guard$
begin
  if to_regprocedure('public.dashboard_sara_tasks(text,uuid)') is not null then
    raise exception 'Sara dashboard RPC already exists; verify instead of overwriting.';
  end if;
  if to_regclass('public.sara_meeting_task_links') is null
    or to_regprocedure('public.home_dashboard_check(text)') is null
    or to_regprocedure('public.home_dashboard_owner()') is null
    or to_regprocedure('public.can_see_task_row(uuid,uuid,uuid)') is null then
    raise exception 'Wrong database or missing Sara/Task Hub prerequisites.';
  end if;
end $guard$;

-- Read real AI-linked tasks only. Reuse the existing Dashboard authorization and task visibility rule.
create function public.dashboard_sara_tasks(p_key text, p_project uuid default null)
returns jsonb language plpgsql volatile security definer set search_path=public,pg_temp as $$
declare
  v_me uuid := public.home_dashboard_owner();
  v_claims text := current_setting('request.jwt.claims', true);
  v_result jsonb;
begin
  perform public.home_dashboard_check(p_key);
  if v_me is null then raise exception 'Owner has no Task Hub account.'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_me,'role','authenticated')::text,true);
  begin
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',t.id, 'title',t.title, 'due',t.due_date, 'priority',t.priority,
      'project_id',p.id,'project',p.name,'color',p.color,'workspace',w.name,
      'bucket_id',t.bucket_id,'bucket',b.name,'done',t.done,'sara_ai',true,
      'mine',exists(select 1 from public.task_assignees a where a.task_id=t.id and a.user_id=v_me),
      'by_me',t.created_by=v_me,
      'assignees',coalesce((select jsonb_agg(coalesce(nullif(pr.full_name,''),pr.email) order by pr.full_name) from public.task_assignees a join public.profiles pr on pr.id=a.user_id where a.task_id=t.id),'[]'::jsonb),
      'assignee_ids',coalesce((select jsonb_agg(a.user_id) from public.task_assignees a where a.task_id=t.id),'[]'::jsonb),
      'checks',(select count(*) from public.checklist_items c where c.task_id=t.id),
      'checked',(select count(*) from public.checklist_items c where c.task_id=t.id and c.done)
    ) order by t.due_date nulls last,t.id),'[]'::jsonb) into v_result
    from public.sara_meeting_task_links l join public.tasks t on t.id=l.task_id
    join public.projects p on p.id=t.project_id join public.workspaces w on w.id=p.workspace_id
    left join public.buckets b on b.id=t.bucket_id
    where l.owner_kind='sara_ai' and not p.archived
      and (p_project is null and not t.done or p_project=p.id)
      and public.can_see_task_row(t.project_id,t.created_by,t.id);
  exception when others then
    perform set_config('request.jwt.claims',coalesce(v_claims,''),true);
    raise;
  end;
  perform set_config('request.jwt.claims',coalesce(v_claims,''),true);
  return v_result;
end;
$$;
revoke all on function public.dashboard_sara_tasks(text,uuid) from public;
grant execute on function public.dashboard_sara_tasks(text,uuid) to anon,authenticated;
commit;
