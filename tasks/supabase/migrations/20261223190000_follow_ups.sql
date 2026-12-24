-- Follow-ups on SS's tasks, for the SS Dashboard: whom to ask about a task,
-- when to ask next, and what they answered.
--  * One follow-up per task: a Task Hub person or anyone else (name, WhatsApp
--    number), a date, and a status: pending → answered → done.
--  * Every step is kept in follow_up_events: asked, answer, moved, closed.
--  * Someone who uses the RMI ERP is asked by an alert there (the dashboard
--    sends it) and answers there: erp_follow_up / erp_follow_up_answer. They
--    see the question and the task's title only, never the task itself, so a
--    follow-up on a personal task can go to anyone.
--  * A task marked done closes its follow-up; opened again, it comes back.
-- Not the same as task_followups (20261111260000), the log of due-date alerts.
-- Adds only: no existing table, function or row changes.

create table if not exists public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null unique references public.tasks (id) on delete cascade,
  person_id uuid references public.profiles (id) on delete set null,
  person_name text not null check (length(trim(person_name)) between 1 and 120),
  phone text not null default '' check (phone ~ '^\+?[0-9]{0,15}$'),
  follow_on date not null,
  status text not null default 'pending' check (status in ('pending', 'answered', 'done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists follow_ups_open_idx on public.follow_ups (follow_on) where status <> 'done';

create table if not exists public.follow_up_events (
  id bigint generated always as identity primary key,
  follow_up_id uuid not null references public.follow_ups (id) on delete cascade,
  kind text not null check (kind in ('asked', 'answer', 'moved', 'closed', 'reopened')),
  channel text check (channel in ('erp', 'whatsapp')),
  person_name text not null default '',
  body text not null default '' check (length(body) <= 2000),
  on_date date,
  created_at timestamptz not null default now()
);
create index if not exists follow_up_events_idx on public.follow_up_events (follow_up_id, id);

-- Reached only through the key-guarded functions below.
alter table public.follow_ups enable row level security;
alter table public.follow_up_events enable row level security;
revoke all on public.follow_ups, public.follow_up_events from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The task's tick closes (or brings back) its follow-up
-- ---------------------------------------------------------------------------
create or replace function public.follow_up_task_done()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if new.done then
    update public.follow_ups set status = 'done', updated_at = now()
     where task_id = new.id and status <> 'done' returning id into v_id;
    if v_id is not null then
      insert into public.follow_up_events (follow_up_id, kind, body) values (v_id, 'closed', 'Task done');
    end if;
  else
    -- only one that the tick itself closed
    update public.follow_ups f set status = 'pending', updated_at = now()
     where f.task_id = new.id and f.status = 'done'
       and (select e.kind = 'closed' and e.body = 'Task done' from public.follow_up_events e
             where e.follow_up_id = f.id order by e.id desc limit 1)
    returning id into v_id;
    if v_id is not null then
      insert into public.follow_up_events (follow_up_id, kind, body) values (v_id, 'reopened', 'Task opened again');
    end if;
  end if;
  return null;
end;
$$;
revoke all on function public.follow_up_task_done() from public, anon, authenticated;
drop trigger if exists tasks_follow_up_done on public.tasks;
create trigger tasks_follow_up_done after update of done on public.tasks
  for each row when (old.done is distinct from new.done) execute function public.follow_up_task_done();

-- ---------------------------------------------------------------------------
-- SS Dashboard (its key; runs as the owner)
-- ---------------------------------------------------------------------------
-- The owner may see this task, or an error.
create or replace function public.follow_up_check_task(p_task uuid)
returns void language plpgsql volatile security definer set search_path = public as $$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v_ok boolean;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', public.home_dashboard_owner(), 'role', 'authenticated')::text, true);
  v_ok := public.can_see_task(p_task);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  if v_ok is not true then raise exception 'Task not found.'; end if;
end;
$$;
revoke all on function public.follow_up_check_task(uuid) from public, anon, authenticated;

-- Uses the RMI ERP: in the workspace RMI's key opens.
create or replace function public.follow_up_in_erp(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.erp_keys k join public.workspace_members m on m.workspace_id = k.workspace_id
                  where k.name = 'RMI' and m.user_id = p_user);
$$;
revoke all on function public.follow_up_in_erp(uuid) from public, anon, authenticated;

create or replace function public.follow_up_json(f public.follow_ups)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', f.id, 'task_id', f.task_id, 'task', t.title, 'project', p.name,
    'person_id', f.person_id, 'person', f.person_name, 'phone', f.phone,
    'email', pr.email, 'erp', f.person_id is not null and public.follow_up_in_erp(f.person_id),
    'on', f.follow_on, 'status', f.status,
    'asked_at', (select max(e.created_at) from public.follow_up_events e where e.follow_up_id = f.id and e.kind = 'asked'),
    'answer', (select jsonb_build_object('body', e.body, 'by', e.person_name, 'at', e.created_at)
                 from public.follow_up_events e where e.follow_up_id = f.id and e.kind = 'answer' order by e.id desc limit 1))
  from public.tasks t join public.projects p on p.id = t.project_id
  left join public.profiles pr on pr.id = f.person_id
  where t.id = f.task_id;
$$;
revoke all on function public.follow_up_json(public.follow_ups) from public, anon, authenticated;

-- Every open follow-up, the oldest date first.
create or replace function public.dashboard_follow_ups(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.home_dashboard_check(p_key);
  return coalesce((
    select jsonb_agg(public.follow_up_json(f) order by f.follow_on, f.created_at)
      from public.follow_ups f
      join public.tasks t on t.id = f.task_id and not t.done
      join public.projects p on p.id = t.project_id and not p.archived
     where f.status <> 'done'), '[]'::jsonb);
end;
$$;

-- One task's follow-up with its history, and the people to choose from.
create or replace function public.dashboard_follow_up(p_key text, p_task uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_me uuid := public.home_dashboard_owner();
begin
  perform public.home_dashboard_check(p_key);
  perform public.follow_up_check_task(p_task);
  return jsonb_build_object(
    'follow_up', (select public.follow_up_json(f) from public.follow_ups f where f.task_id = p_task),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'channel', e.channel, 'person', e.person_name,
                                          'body', e.body, 'on', e.on_date, 'at', e.created_at) order by e.id desc)
        from public.follow_up_events e join public.follow_ups f on f.id = e.follow_up_id where f.task_id = p_task), '[]'::jsonb),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'name', x.name, 'erp', public.follow_up_in_erp(x.id),
               'assigned', exists (select 1 from public.task_assignees a where a.task_id = p_task and a.user_id = x.id),
               'phone', coalesce((select o.phone from public.follow_ups o where o.person_id = x.id and o.phone <> ''
                                   order by o.updated_at desc limit 1), '')) order by x.name)
        from (select distinct pr.id, coalesce(nullif(pr.full_name, ''), pr.email) as name
                from public.workspace_members mine
                join public.workspace_members m on m.workspace_id = mine.workspace_id
                join public.profiles pr on pr.id = m.user_id
               where mine.user_id = v_me and pr.id <> v_me) x), '[]'::jsonb),
    -- people outside Task Hub asked before, offered again with their number
    'others', coalesce((
      select jsonb_agg(jsonb_build_object('name', o.person_name, 'phone', o.phone) order by o.person_name)
        from (select distinct on (lower(person_name)) person_name, phone from public.follow_ups
               where person_id is null order by lower(person_name), updated_at desc) o), '[]'::jsonb));
end;
$$;

-- Sets or changes whom to ask and when. A finished one starts again.
create or replace function public.dashboard_follow_up_save(p_key text, p_task uuid, p_person uuid, p_name text, p_phone text, p_on date)
returns uuid language plpgsql volatile security definer set search_path = public as $$
declare
  v_old public.follow_ups;
  v_id uuid;
  v_name text := left(trim(coalesce(p_name, '')), 120);
begin
  perform public.home_dashboard_check(p_key);
  perform public.follow_up_check_task(p_task);
  if exists (select 1 from public.tasks where id = p_task and done) then raise exception 'This task is already done.'; end if;
  if p_on is null then raise exception 'Choose the follow-up date.'; end if;
  if p_person is not null then
    select coalesce(nullif(full_name, ''), email) into v_name from public.profiles where id = p_person;
    if v_name is null then raise exception 'Person not found.'; end if;
    v_name := left(v_name, 120);
  end if;
  if v_name = '' then raise exception 'Choose whom to ask.'; end if;

  select * into v_old from public.follow_ups where task_id = p_task for update;
  insert into public.follow_ups as f (task_id, person_id, person_name, phone, follow_on)
  values (p_task, p_person, v_name, coalesce(p_phone, ''), p_on)
  on conflict (task_id) do update
    set person_id = excluded.person_id, person_name = excluded.person_name, phone = excluded.phone,
        follow_on = excluded.follow_on, updated_at = now(),
        -- a new date or person, or a finished one: to be asked (again)
        status = case when f.status <> 'pending' and (f.status = 'done' or f.follow_on <> excluded.follow_on
                           or f.person_id is distinct from excluded.person_id or f.person_name <> excluded.person_name)
                      then 'pending' else f.status end
  returning id into v_id;
  if v_old.id is not null and v_old.status = 'done' then
    insert into public.follow_up_events (follow_up_id, kind, person_name, on_date) values (v_id, 'reopened', v_name, p_on);
  elsif v_old.id is not null and (v_old.follow_on <> p_on or v_old.person_name <> v_name) then
    insert into public.follow_up_events (follow_up_id, kind, person_name, on_date) values (v_id, 'moved', v_name, p_on);
  end if;
  return v_id;
end;
$$;

-- One step: {op: asked, channel, body} | {op: answer, body} | {op: move, on} | {op: close}
create or replace function public.dashboard_follow_up_apply(p_key text, p_id uuid, p_op jsonb)
returns void language plpgsql volatile security definer set search_path = public as $$
declare
  f public.follow_ups;
  v_op text := p_op ->> 'op';
  v_body text := left(trim(coalesce(p_op ->> 'body', '')), 2000);
  v_on date;
begin
  perform public.home_dashboard_check(p_key);
  select * into f from public.follow_ups where id = p_id for update;
  if f.id is null then raise exception 'Follow-up not found.'; end if;
  perform public.follow_up_check_task(f.task_id);
  if f.status = 'done' then raise exception 'This follow-up is already closed.'; end if;

  if v_op = 'asked' then
    insert into public.follow_up_events (follow_up_id, kind, channel, person_name, body)
    values (p_id, 'asked', p_op ->> 'channel', f.person_name, v_body);
    update public.follow_ups set status = 'pending', updated_at = now() where id = p_id;
  elsif v_op = 'answer' then
    if v_body = '' then raise exception 'Write the answer first.'; end if;
    insert into public.follow_up_events (follow_up_id, kind, person_name, body) values (p_id, 'answer', f.person_name, v_body);
    update public.follow_ups set status = 'answered', updated_at = now() where id = p_id;
  elsif v_op = 'move' then
    v_on := nullif(p_op ->> 'on', '')::date;
    if v_on is null then raise exception 'Choose the next date.'; end if;
    insert into public.follow_up_events (follow_up_id, kind, person_name, on_date) values (p_id, 'moved', f.person_name, v_on);
    update public.follow_ups set follow_on = v_on, status = 'pending', updated_at = now() where id = p_id;
  elsif v_op = 'close' then
    insert into public.follow_up_events (follow_up_id, kind, person_name) values (p_id, 'closed', f.person_name);
    update public.follow_ups set status = 'done', updated_at = now() where id = p_id;
  else
    raise exception 'Unknown change.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- RMI ERP: the person asked reads the question and answers
-- ---------------------------------------------------------------------------
-- The follow-up, only for the person it asks, and only once it was asked in the ERP.
create or replace function public.erp_follow_up_row(p_key text, p_email text, p_id uuid)
returns public.follow_ups language plpgsql stable security definer set search_path = public as $$
declare
  v_ws uuid := public.erp_workspace(p_key);
  v_me uuid := public.erp_user(p_email);
  f public.follow_ups;
begin
  if not exists (select 1 from public.erp_keys where name = 'RMI' and workspace_id = v_ws) then
    raise exception 'Follow-up not found.';
  end if;
  select * into f from public.follow_ups x
   where x.id = p_id and v_me is not null and x.person_id = v_me
     and exists (select 1 from public.follow_up_events e where e.follow_up_id = x.id and e.kind = 'asked' and e.channel = 'erp'
                    and e.person_name = x.person_name);
  if f.id is null then raise exception 'Follow-up not found.'; end if;
  return f;
end;
$$;
revoke all on function public.erp_follow_up_row(text, text, uuid) from public, anon, authenticated;

create or replace function public.erp_follow_up(p_key text, p_email text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  f public.follow_ups := public.erp_follow_up_row(p_key, p_email, p_id);
begin
  return (
    select jsonb_build_object(
      'id', f.id, 'task', (select title from public.tasks where id = f.task_id),
      'asked_by', (select coalesce(nullif(full_name, ''), email) from public.profiles where id = public.home_dashboard_owner()),
      'question', q.body, 'asked_at', q.created_at, 'closed', f.status = 'done',
      -- the answers given since this question
      'answers', coalesce((select jsonb_agg(jsonb_build_object('body', a.body, 'at', a.created_at) order by a.id)
                             from public.follow_up_events a where a.follow_up_id = f.id and a.kind = 'answer' and a.id > q.id), '[]'::jsonb))
      from public.follow_up_events q
     where q.follow_up_id = f.id and q.kind = 'asked' and q.channel = 'erp' and q.person_name = f.person_name
     order by q.id desc limit 1);
end;
$$;

create or replace function public.erp_follow_up_answer(p_key text, p_email text, p_id uuid, p_body text)
returns void language plpgsql volatile security definer set search_path = public as $$
declare
  f public.follow_ups := public.erp_follow_up_row(p_key, p_email, p_id);
  v_body text := left(trim(coalesce(p_body, '')), 2000);
begin
  if v_body = '' then raise exception 'Write the answer first.'; end if;
  perform 1 from public.follow_ups where id = p_id for update;
  if (select status from public.follow_ups where id = p_id) = 'done' then raise exception 'This follow-up is already closed.'; end if;
  insert into public.follow_up_events (follow_up_id, kind, channel, person_name, body) values (p_id, 'answer', 'erp', f.person_name, v_body);
  update public.follow_ups set status = 'answered', updated_at = now() where id = p_id;
end;
$$;

revoke all on function
  public.dashboard_follow_ups(text), public.dashboard_follow_up(text, uuid),
  public.dashboard_follow_up_save(text, uuid, uuid, text, text, date), public.dashboard_follow_up_apply(text, uuid, jsonb),
  public.erp_follow_up(text, text, uuid), public.erp_follow_up_answer(text, text, uuid, text)
from public;
grant execute on function
  public.dashboard_follow_ups(text), public.dashboard_follow_up(text, uuid),
  public.dashboard_follow_up_save(text, uuid, uuid, text, text, date), public.dashboard_follow_up_apply(text, uuid, jsonb),
  public.erp_follow_up(text, text, uuid), public.erp_follow_up_answer(text, text, uuid, text)
to anon, authenticated;
