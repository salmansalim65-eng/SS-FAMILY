-- SS Dashboard alerts for work on tasks (30/12/2026).
--
-- 1. When someone ticks a task done (or opens it again), the task's creator and the project's owners get a
--    notification, as they already do for a comment or a later due date. Not the person who did it.
-- 2. The SS Dashboard reads SS's unread notifications of that kind (completed, reopened, comment, postponed)
--    through the same key as dashboard_tasks, and marks them read. Read here = read in Task Hub's bell too.

create or replace function public.notify_task_done()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_actor uuid := auth.uid();
  v_who text;
  v_kind text := case when new.done then 'completed' else 'reopened' end;
begin
  if new.done is not distinct from old.done then
    return new;
  end if;
  v_who := coalesce((select nullif(full_name, '') from public.profiles where id = v_actor), 'Someone');
  insert into public.notifications (user_id, kind, title, body, project_id, task_id, actor_id)
  select distinct u, v_kind,
         v_who || case when new.done then ' completed: ' else ' opened again: ' end || left(new.title, 120),
         coalesce((select name from public.projects where id = new.project_id), ''),
         new.project_id, new.id, v_actor
    from (select new.created_by as u
          union
          select pm.user_id from public.project_members pm where pm.project_id = new.project_id and pm.role = 'owner') x
   where u is not null and u is distinct from v_actor;
  return new;
end;
$$;

drop trigger if exists tasks_notify_done on public.tasks;
create trigger tasks_notify_done
  after update of done on public.tasks
  for each row execute function public.notify_task_done();

-- What the dashboard's 🔔 shows: work others did on SS's tasks, unread, last 30 days.
create or replace function public.home_dashboard_inbox(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_owner uuid;
begin
  perform public.home_dashboard_check(p_key);
  v_owner := public.home_dashboard_owner();
  return jsonb_build_object(
    'authorizations', '[]'::jsonb,
    'alerts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', n.id,
               'title', n.title,
               'body', nullif(n.body, ''),
               'link', coalesce(n.link, case when n.project_id is not null
                                             then '/p/' || n.project_id || coalesce('?task=' || n.task_id, '') end),
               'at', n.created_at)
             order by n.created_at desc)
        from (select * from public.notifications
               where user_id = v_owner and read_at is null
                 and kind in ('completed', 'reopened', 'comment', 'postponed')
                 and actor_id is distinct from v_owner
                 and created_at > now() - interval '30 days'
               order by created_at desc
               limit 30) n), '[]'::jsonb));
end;
$$;

-- Marks one of those alerts read, or all of them when p_id is null.
create or replace function public.home_dashboard_alert_read(p_key text, p_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.home_dashboard_check(p_key);
  update public.notifications
     set read_at = now()
   where user_id = public.home_dashboard_owner() and read_at is null
     and kind in ('completed', 'reopened', 'comment', 'postponed')
     and (p_id is null or id = p_id);
end;
$$;

revoke all on function public.notify_task_done() from public, anon, authenticated;
revoke all on function public.home_dashboard_inbox(text) from public;
revoke all on function public.home_dashboard_alert_read(text, uuid) from public;
grant execute on function public.home_dashboard_inbox(text) to anon, authenticated;
grant execute on function public.home_dashboard_alert_read(text, uuid) to anon, authenticated;
