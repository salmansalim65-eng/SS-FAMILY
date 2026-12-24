-- Checks for 20261223190000_follow_ups.sql, on a local throwaway database with
-- every Task Hub migration loaded. Rolls back; never run it on the live one.
begin;
set local client_min_messages = notice;
alter table auth.users disable trigger user;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'owner@test.local'),
  ('00000000-0000-0000-0000-000000000002', 'ahmed@test.local'),
  ('00000000-0000-0000-0000-000000000003', 'bilal@test.local');
insert into public.profiles (id, email, full_name) select id, email, split_part(email, '@', 1) from auth.users
  on conflict do nothing;
insert into public.home_dashboard_key (key_hash) values (encode(sha256('dash'), 'hex'))
  on conflict (id) do update set key_hash = excluded.key_hash;

-- the owner, for this test only
create or replace function public.home_dashboard_owner()
returns uuid language sql stable security definer set search_path = public as $$
  select '00000000-0000-0000-0000-000000000001'::uuid;
$$;

do $$
declare
  me constant uuid := '00000000-0000-0000-0000-000000000001';
  ahmed constant uuid := '00000000-0000-0000-0000-000000000002';
  bilal constant uuid := '00000000-0000-0000-0000-000000000003';
  rmi uuid; mbl uuid; own uuid; proj uuid; task uuid; task2 uuid; fu uuid; j jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', me)::text, true);
  insert into workspaces (name, created_by) values ('RMI', me) returning id into rmi;
  insert into workspaces (name, created_by) values ('MBL', me) returning id into mbl;
  insert into workspaces (name, created_by) values ('Personal', me) returning id into own;
  insert into workspace_members (workspace_id, user_id, role) values (rmi, me, 'owner'), (mbl, me, 'owner'), (own, me, 'owner') on conflict do nothing;
  insert into workspace_members (workspace_id, user_id, role) values (rmi, ahmed, 'member'), (mbl, bilal, 'member');
  insert into erp_keys (name, key_hash, workspace_id) values
    ('RMI', encode(sha256('rmi'), 'hex'), rmi), ('MBL', encode(sha256('mbl'), 'hex'), mbl);
  insert into projects (workspace_id, name, created_by) values (own, 'Ghar', me) returning id into proj;
  insert into tasks (project_id, title, created_by) values (proj, 'Paint ka rate', me) returning id into task;
  insert into tasks (project_id, title, created_by) values (proj, 'Gaari ki service', me) returning id into task2;
  perform set_config('request.jwt.claims', '', true);

  -- a wrong key gets nothing
  begin perform dashboard_follow_ups('bad'); raise 'FAIL: bad key accepted'; exception when insufficient_privilege then null; end;
  assert dashboard_follow_ups('dash') = '[]', 'nothing at first';

  -- the people: ERP users are marked
  j := dashboard_follow_up('dash', task);
  assert j -> 'follow_up' = 'null', 'no follow-up yet';
  assert (select (p ->> 'erp')::boolean from jsonb_array_elements(j -> 'people') p where p ->> 'name' = 'ahmed'), 'ahmed is on the ERP';
  assert not (select (p ->> 'erp')::boolean from jsonb_array_elements(j -> 'people') p where p ->> 'name' = 'bilal'), 'bilal is not';

  -- set, then not readable in the ERP until asked there
  fu := dashboard_follow_up_save('dash', task, ahmed, null, '', '2026-12-23');
  begin perform erp_follow_up('rmi', 'ahmed@test.local', fu); raise 'FAIL: read before asked'; exception when raise_exception then assert sqlerrm = 'Follow-up not found.', sqlerrm; end;
  perform dashboard_follow_up_apply('dash', fu, '{"op":"asked","channel":"erp","body":"Kya bana?"}');
  j := erp_follow_up('rmi', 'AHMED@test.local', fu);
  assert j ->> 'question' = 'Kya bana?' and j ->> 'task' = 'Paint ka rate' and j ->> 'asked_by' = 'owner', j::text;
  -- nobody else, and not through another ERP's key
  begin perform erp_follow_up('rmi', 'bilal@test.local', fu); raise 'FAIL: other person'; exception when raise_exception then assert sqlerrm = 'Follow-up not found.', sqlerrm; end;
  begin perform erp_follow_up_answer('mbl', 'ahmed@test.local', fu, 'x'); raise 'FAIL: other ERP'; exception when raise_exception then assert sqlerrm = 'Follow-up not found.', sqlerrm; end;
  begin perform erp_follow_up_answer('rmi', 'ahmed@test.local', fu, '  '); raise 'FAIL: empty answer'; exception when raise_exception then assert sqlerrm = 'Write the answer first.', sqlerrm; end;

  -- the answer reaches the dashboard
  perform erp_follow_up_answer('rmi', 'ahmed@test.local', fu, 'Kal tak mil jayega');
  j := dashboard_follow_ups('dash') -> 0;
  assert j ->> 'status' = 'answered' and j -> 'answer' ->> 'body' = 'Kal tak mil jayega', j::text;
  assert jsonb_array_length(erp_follow_up('rmi', 'ahmed@test.local', fu) -> 'answers') = 1, 'own answer shown';

  -- next date: pending again; saving the same again adds no history
  perform dashboard_follow_up_apply('dash', fu, '{"op":"move","on":"2026-12-26"}');
  perform dashboard_follow_up_save('dash', task, ahmed, null, '', '2026-12-26');
  j := dashboard_follow_up('dash', task);
  assert j -> 'follow_up' ->> 'status' = 'pending' and j -> 'follow_up' ->> 'on' = '2026-12-26', j::text;
  assert (select string_agg(e ->> 'kind', ',') from jsonb_array_elements(j -> 'events') e) = 'moved,answer,asked', j::text;

  -- asked someone else since: ahmed no longer reads it
  perform dashboard_follow_up_save('dash', task, null, 'Rashid', '966500000000', '2026-12-26');
  begin perform erp_follow_up('rmi', 'ahmed@test.local', fu); raise 'FAIL: replaced person reads'; exception when raise_exception then assert sqlerrm = 'Follow-up not found.', sqlerrm; end;
  assert dashboard_follow_up('dash', task2) -> 'others' -> 0 ->> 'phone' = '966500000000', 'the number is offered again';
  perform dashboard_follow_up_save('dash', task, ahmed, null, '', '2026-12-26');

  -- the tick closes it, unticking brings it back; closed by hand stays closed
  update tasks set done = true where id = task;
  assert dashboard_follow_ups('dash') = '[]', 'closed with the task';
  assert (erp_follow_up('rmi', 'ahmed@test.local', fu) ->> 'closed')::boolean, 'closed in the ERP';
  begin perform erp_follow_up_answer('rmi', 'ahmed@test.local', fu, 'late'); raise 'FAIL: answered closed'; exception when raise_exception then assert sqlerrm like '%already closed%', sqlerrm; end;
  update tasks set done = false where id = task;
  assert dashboard_follow_ups('dash') -> 0 ->> 'status' = 'pending', 'back';
  perform dashboard_follow_up_apply('dash', fu, '{"op":"close"}');
  update tasks set done = true where id = task;
  update tasks set done = false where id = task;
  assert dashboard_follow_ups('dash') = '[]', 'closed by hand stays closed';
  -- and can be started again
  perform dashboard_follow_up_save('dash', task, ahmed, null, '', '2026-12-28');
  assert dashboard_follow_ups('dash') -> 0 ->> 'status' = 'pending', 'started again';

  -- a deleted task takes its follow-up along
  delete from tasks where id = task;
  assert not exists (select 1 from follow_ups), 'gone';
  raise notice 'follow-ups: all checks passed';
end $$;

-- the tables are out of reach for browsers
set local role authenticated;
do $$ begin perform 1 from public.follow_ups; raise 'FAIL: table readable'; exception when insufficient_privilege then null; end $$;
do $$ begin perform public.erp_follow_up_row('rmi', 'ahmed@test.local', gen_random_uuid()); raise 'FAIL: inner function callable'; exception when insufficient_privilege then null; end $$;
rollback;
