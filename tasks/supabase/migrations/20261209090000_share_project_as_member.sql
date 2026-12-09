-- Sharing a whole project makes the person a project MEMBER (sees every task
-- in it); assigning one task by email makes them a project GUEST (sees only
-- their own tasks). Before, both made a guest, so a shared project looked
-- empty to the person it was shared with (SS, 09/12/2026: Villa To Do shared
-- with Khubaib showed no tasks).
--  * invitations.project_role: the project role the invite gives ('member'
--    from dashboard_project_share; null = as before, from the invite's role).
--  * accept_invitation uses it, and lifts a guest to member on a share.
--  * can_see_task_row: only a project guest is limited to their own tasks
--    (a workspace guest who was shared the project sees it all).
-- Data: Khubaib → member of Villa To Do; Muhammad Ahsan → guest of My Tasks
-- (given two of its tasks, not the project).
-- Applied live on 09/12/2026.

alter table public.invitations add column if not exists project_role text check (project_role in ('member', 'guest'));

do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.dashboard_project_share(text,uuid,text)'::regprocedure);
  v_new := replace(v_def,
    'insert into public.invitations (project_id, email, role, invited_by) values (p_project, v_email, ''guest'', v_me) returning token into v_token;',
    'insert into public.invitations (project_id, email, role, invited_by, project_role) values (p_project, v_email, ''guest'', v_me, ''member'') returning token into v_token;');
  v_new := replace(v_new,
    'insert into public.project_members (project_id, user_id) values (p_project, v_user) on conflict do nothing;',
    'insert into public.project_members (project_id, user_id, role) values (p_project, v_user, ''member'')
        on conflict (project_id, user_id) do update set role = case when public.project_members.role = ''guest'' then ''member'' else public.project_members.role end;');
  if v_new <> v_def then execute v_new; end if;

  v_def := pg_get_functiondef('public.accept_invitation(text)'::regprocedure);
  v_new := replace(v_def,
    'insert into public.project_members (project_id, user_id, role) values (inv.project_id, auth.uid(), case when inv.role = ''guest'' then ''guest'' else ''member'' end) on conflict do nothing;',
    'insert into public.project_members (project_id, user_id, role)
    values (inv.project_id, auth.uid(), coalesce(inv.project_role, case when inv.role = ''guest'' then ''guest'' else ''member'' end))
    on conflict (project_id, user_id) do update
      set role = case when public.project_members.role = ''guest'' and excluded.role = ''member'' then ''member'' else public.project_members.role end;');
  if v_new <> v_def then execute v_new; end if;
end $$;

create or replace function public.can_see_task_row(p_project uuid, p_created_by uuid, p_task uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_see_project(p_project)
     and (
       not public.is_project_guest(p_project, auth.uid())
       or p_created_by = auth.uid()
       or exists (select 1 from public.task_assignees a where a.task_id = p_task and a.user_id = auth.uid())
       or exists (select 1 from public.tasks t join public.bucket_members bm on bm.bucket_id = t.bucket_id
                   where t.id = p_task and bm.user_id = auth.uid())
       or public.is_project_owner(p_project, auth.uid()));
$$;
revoke all on function public.can_see_task_row(uuid, uuid, uuid) from public, anon;
grant execute on function public.can_see_task_row(uuid, uuid, uuid) to authenticated;

update public.project_members pm set role = 'member'
  from public.projects p, public.profiles pr
 where p.id = pm.project_id and pr.id = pm.user_id and p.name = 'Villa To Do' and lower(pr.email) = 'khubimbl11@gmail.com' and pm.role = 'guest';
update public.project_members pm set role = 'guest'
  from public.projects p, public.profiles pr
 where p.id = pm.project_id and pr.id = pm.user_id and p.name = 'My Tasks' and pr.full_name = 'Muhammad Ahsan' and pm.role = 'member';
