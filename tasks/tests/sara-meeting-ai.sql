-- Isolated regression fixture. No production data or credentials.
create extension if not exists pgcrypto;
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
-- The real helpers are scoped by workspace key and authenticated email.
create table public.workspaces(id uuid primary key);
create table public.profiles(id uuid primary key,email text);
create table public.workspace_members(workspace_id uuid,user_id uuid,role text);
create table public.projects(id uuid primary key,workspace_id uuid references public.workspaces(id),archived boolean default false);
create table public.buckets(id uuid primary key default gen_random_uuid(),project_id uuid references public.projects(id),name text,position double precision);
create table public.tasks(id uuid primary key default gen_random_uuid(),project_id uuid references public.projects(id),bucket_id uuid references public.buckets(id),title text,due_date date,created_by uuid references public.profiles(id),position double precision,notes text);
create table public.task_assignees(task_id uuid,user_id uuid);
create function public.erp_workspace(k text) returns uuid language plpgsql as $$ begin if k <> 'test-key' then raise exception 'Bad key'; end if; return '10000000-0000-0000-0000-000000000001'; end $$;
create function public.erp_user(e text) returns uuid language sql as $$ select id from public.profiles where email=e $$;
create function public.can_see_project(p uuid) returns boolean language sql as $$ select exists(select 1 from public.projects pr join public.workspace_members wm on wm.workspace_id=pr.workspace_id where pr.id=p and wm.user_id=auth.uid()) $$;
create function public.can_see_task_row(p uuid,c uuid,t uuid) returns boolean language sql as $$ select public.can_see_project(p) $$;
insert into public.workspaces values('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002');
insert into public.profiles values('10000000-0000-0000-0000-000000000003','member@test.local'),('10000000-0000-0000-0000-000000000004','guest@test.local');
insert into public.workspace_members values('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','member'),('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000004','guest');
insert into public.projects values('10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000001',false),('10000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-000000000002',false);
\ir ../supabase/migrations/20261231163000_sara_meeting_ai_bucket.sql
do $$
declare a uuid; b uuid;
begin
  a := public.erp_sara_meeting_task_add('test-key','member@test.local','10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000007','Approved AI work','2027-01-04');
  b := public.erp_sara_meeting_task_add('test-key','member@test.local','10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000007','Approved AI work','2027-01-04');
  if a <> b or (select count(*) from public.tasks) <> 1 or (select count(*) from public.buckets where name='Sara (AI)') <> 1 then raise exception 'Non-idempotent'; end if;
  if exists(select 1 from public.task_assignees where task_id=a) then raise exception 'Fake employee assignment'; end if;
  if not exists(select 1 from public.sara_meeting_task_links where task_id=a and owner_kind='sara_ai') then raise exception 'Missing AI identity'; end if;
  begin
    perform public.erp_sara_meeting_task_add('test-key','guest@test.local','10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000008','Denied',null);
    raise exception 'unexpected allowed';
  exception when others then if sqlerrm='unexpected allowed' then raise; end if; end;
  begin
    perform public.erp_sara_meeting_task_add('test-key','member@test.local','10000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-000000000008','Denied',null);
    raise exception 'unexpected allowed';
  exception when others then if sqlerrm='unexpected allowed' then raise; end if; end;
  delete from public.tasks where id=a;
  begin
    perform public.erp_sara_meeting_task_add('test-key','member@test.local','10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000007','Retry',null);
    raise exception 'unexpected allowed';
  exception when others then if sqlerrm='unexpected allowed' then raise; end if; end;
end $$;
