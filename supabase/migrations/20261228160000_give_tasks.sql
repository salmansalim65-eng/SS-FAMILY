-- ============================================================================
-- SS-FAMILY :: give several tasks to one person at once
--
-- Head only. The person gets one notification for the lot, not one per task.
-- ============================================================================
create or replace function public.trg_task_updated()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_who text;
begin
  -- re-assignment (give_tasks() sends its own single notice)
  if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null
     and coalesce(current_setting('app.giving_tasks', true), '') <> 'on' then
    perform public.fn_notify(
      array[new.assigned_to],
      'task_assigned',
      'Task assigned to you: ' || new.title,
      format('"%s" is now yours%s.', new.title,
             case when new.due_date is null then ''
                  else ', due ' || to_char(new.due_date, 'DD Mon YYYY') end),
      'task', new.id, '/tasks'
    );
  end if;

  -- completion
  if new.status = 'completed' and old.status is distinct from 'completed' then
    select name into v_who from public.users where id = new.assigned_to;
    perform public.fn_notify(
      array_remove(array[new.created_by], null) || public.fn_users_by_role('head'),
      'task_completed',
      'Task completed: ' || new.title,
      format('%s marked "%s" as completed.', coalesce(v_who, 'Someone'), new.title),
      'task', new.id, '/tasks'
    );

    -- an approved menu item follows its task through to completion
    if new.menu_item_id is not null then
      update public.menu_items set status = 'completed'
       where id = new.menu_item_id and status in ('approved', 'in_progress');
    end if;
  end if;

  if new.status = 'in_progress' and old.status is distinct from 'in_progress'
     and new.menu_item_id is not null then
    update public.menu_items set status = 'in_progress'
     where id = new.menu_item_id and status = 'approved';
  end if;

  return null;
end $$;

create or replace function public.give_tasks(p_tasks uuid[], p_user uuid)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  given   integer;
  first_t public.tasks;
begin
  if not public.is_head() then
    raise exception 'Only the head of family can give out tasks';
  end if;
  if not exists (select 1 from public.users where id = p_user and is_active) then
    raise exception 'That person is not in the family list';
  end if;

  select * into first_t from public.tasks
   where id = any (p_tasks) and status <> 'completed' and assigned_to is distinct from p_user
   order by due_date nulls last, due_time nulls last limit 1;

  perform set_config('app.giving_tasks', 'on', true);
  update public.tasks set assigned_to = p_user
   where id = any (p_tasks) and status <> 'completed' and assigned_to is distinct from p_user;
  get diagnostics given = row_count;
  perform set_config('app.giving_tasks', 'off', true);

  if given > 0 then
    perform public.fn_notify(
      array[p_user], 'task_assigned',
      case when given = 1 then 'Task assigned to you: ' || first_t.title
           else given || ' tasks assigned to you' end,
      case when given = 1 then '' else 'First: ' || first_t.title end
        || case when first_t.due_date is null then ''
                else case when given = 1 then 'Due ' else ', due ' end
                     || to_char(first_t.due_date, 'DD Mon YYYY') end,
      'task', first_t.id, '/tasks');
  end if;
  return given;
end $$;
revoke all on function public.give_tasks(uuid[], uuid) from public, anon;
grant execute on function public.give_tasks(uuid[], uuid) to authenticated;
