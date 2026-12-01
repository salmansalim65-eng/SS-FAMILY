-- Assign by email: anyone in a project can give a task to a new person, who
-- joins that project as a GUEST.
--  * project_members.role gains 'guest'. A project guest sees only the tasks
--    they are assigned to or created (can_see_task_row), like a workspace guest.
--  * erp_task_assign_email / dashboard_task_assign_email: adding a new person
--    no longer needs the project owner — any member of the project may — and
--    the person is added with project role 'guest'. Invite links made this way
--    also join the project as a guest when accepted.
--  * The project owner(s) get a notification when a guest is added.
--  * A guest cannot create tasks in that project.
--  * A guest with no task left in the project (assigned or pending) leaves it.
-- People already in the project keep their role.
-- SS, 01/12/2026: "assign by email ... us user ko sirf wohi task nazar aye jo usko assign ho".

alter table public.project_members drop constraint if exists project_members_role_check;
alter table public.project_members add constraint project_members_role_check check (role in ('owner', 'member', 'guest'));

create or replace function public.is_project_guest(p_project uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.project_members where project_id = p_project and user_id = p_user and role = 'guest');
$$;
revoke all on function public.is_project_guest(uuid, uuid) from public, anon;
grant execute on function public.is_project_guest(uuid, uuid) to authenticated;

create or replace function public.can_see_task_row(p_project uuid, p_created_by uuid, p_task uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_see_project(p_project)
     and (
       not (exists (select 1 from public.projects p
                      join public.workspace_members wm on wm.workspace_id = p.workspace_id
                     where p.id = p_project and wm.user_id = auth.uid() and wm.role = 'guest')
            or public.is_project_guest(p_project, auth.uid()))
       or p_created_by = auth.uid()
       or exists (select 1 from public.task_assignees a where a.task_id = p_task and a.user_id = auth.uid())
       or exists (select 1 from public.tasks t join public.bucket_members bm on bm.bucket_id = t.bucket_id
                   where t.id = p_task and bm.user_id = auth.uid())
       or public.is_project_owner(p_project, auth.uid()));
$$;

-- Guests do not add tasks.
drop policy if exists "add tasks" on public.tasks;
create policy "add tasks" on public.tasks for insert to authenticated
  with check (public.can_see_project(project_id) and created_by = auth.uid()
              and not public.is_project_guest(project_id, auth.uid()));

-- Patch the live bodies so nothing else in them changes.
do $$
declare
  r record;
  v_def text;
  v_new text;
begin
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('dashboard_task_assign_email', 'erp_task_assign_email', 'accept_invitation')
  loop
    v_def := pg_get_functiondef(r.oid);
    v_new := v_def;
    if r.proname = 'accept_invitation' then
      v_new := replace(v_new,
        'insert into public.project_members (project_id, user_id) values (inv.project_id, auth.uid()) on conflict do nothing;',
        'insert into public.project_members (project_id, user_id, role) values (inv.project_id, auth.uid(), case when inv.role = ''guest'' then ''guest'' else ''member'' end) on conflict do nothing;');
    else
      v_new := replace(v_new, 'if not public.can_manage_project(v_project) then', 'if not (public.can_see_project(v_project) and not public.is_project_guest(v_project, v_me)) then');
      v_new := replace(v_new, 'Only the project owner can add new people', 'Only people in this project can add new people');
      v_new := replace(v_new,
        'insert into public.project_members (project_id, user_id) values (v_project, v_user) on conflict do nothing;',
        'insert into public.project_members (project_id, user_id, role) values (v_project, v_user, ''guest'') on conflict do nothing;');
    end if;
    if v_new = v_def then raise exception 'Could not patch %', r.proname; end if;
    if r.proname <> 'accept_invitation' and position('''guest'') on conflict do nothing' in v_new) = 0 then
      raise exception 'Could not patch the guest insert in %', r.proname;
    end if;
    execute v_new;
  end loop;
end;
$$;

-- Tell the project owner(s) when a guest joins.
create or replace function public.project_guest_added_alert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_guest text := (select coalesce(nullif(full_name, ''), email) from public.profiles where id = new.user_id);
  v_actor uuid := auth.uid();
  v_who text := (select coalesce(nullif(full_name, ''), email) from public.profiles where id = auth.uid());
  v_project text := (select name from public.projects where id = new.project_id);
begin
  insert into public.notifications (user_id, kind, title, body, project_id, actor_id)
  select pm.user_id, 'guest_added',
         coalesce(v_who, 'Someone') || ' added ' || coalesce(v_guest, 'a guest') || ' as a guest',
         coalesce(v_project, '') || ' · they see only the tasks given to them',
         new.project_id, v_actor
    from public.project_members pm
   where pm.project_id = new.project_id and pm.role = 'owner'
     and pm.user_id is distinct from v_actor;
  return new;
end;
$$;
drop trigger if exists project_members_guest_alert on public.project_members;
create trigger project_members_guest_alert after insert on public.project_members
  for each row when (new.role = 'guest') execute function public.project_guest_added_alert();

-- A guest with nothing left to do in a project leaves it.
create or replace function public.project_guests_cleanup(p_project uuid)
returns void language sql volatile security definer set search_path = public as $$
  delete from public.project_members pm
   where pm.project_id = p_project and pm.role = 'guest'
     and not exists (select 1 from public.task_assignees a join public.tasks t on t.id = a.task_id
                      where t.project_id = p_project and a.user_id = pm.user_id)
     and not exists (select 1 from public.tasks t
                      where t.project_id = p_project and t.created_by = pm.user_id);
$$;
revoke all on function public.project_guests_cleanup(uuid) from public, anon, authenticated;

create or replace function public.task_assignee_removed_cleanup()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_project uuid := (select project_id from public.tasks where id = old.task_id);
begin
  if v_project is not null then perform public.project_guests_cleanup(v_project); end if;
  return null;
end;
$$;
drop trigger if exists task_assignees_guest_cleanup on public.task_assignees;
create trigger task_assignees_guest_cleanup after delete on public.task_assignees
  for each row execute function public.task_assignee_removed_cleanup();

create or replace function public.task_removed_guest_cleanup()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform public.project_guests_cleanup(old.project_id);
  elsif new.project_id is distinct from old.project_id then
    perform public.project_guests_cleanup(old.project_id);
  end if;
  return null;
end;
$$;
drop trigger if exists tasks_guest_cleanup on public.tasks;
create trigger tasks_guest_cleanup after delete or update of project_id on public.tasks
  for each row execute function public.task_removed_guest_cleanup();
