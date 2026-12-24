-- Follow-ups asked by themselves: on its date (or later, if a day was missed)
-- an RMI ERP person's follow-up is alerted once, without SS pressing "ERP Alert".
-- SS, 24/12/2026: the ERP alert goes by itself; WhatsApp stays a button, as SS
-- sends that one.
--  * The dashboard's daily job (/api/follow-ups/due) claims what is due, sends
--    the alert to the RMI ERP and notes it in the history as the button does.
--  * auto_for: the person and date last claimed. One alert for each, however
--    often the job runs; a new date or person is asked again.
--  * Not sent when SS already asked them on or after that date.
-- Adds only: a column and two functions.

alter table public.follow_ups add column if not exists auto_for text;

create or replace function public.dashboard_follow_ups_claim(p_key text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_now timestamp := now() at time zone 'Asia/Riyadh';
  v_rows jsonb;
begin
  perform public.home_dashboard_check(p_key);
  -- nobody is alerted at night
  if v_now::time < time '07:00' then return '[]'::jsonb; end if;
  with due as (
    select f.id
      from public.follow_ups f
      join public.tasks t on t.id = f.task_id and not t.done
      join public.projects p on p.id = t.project_id and not p.archived
     where f.status = 'pending' and f.follow_on <= v_now::date
       and f.person_id is not null and public.follow_up_in_erp(f.person_id)
       and f.auto_for is distinct from f.person_id || ' ' || f.follow_on
       and not exists (select 1 from public.follow_up_events e
                        where e.follow_up_id = f.id and e.kind = 'asked' and e.person_name = f.person_name
                          and (e.created_at at time zone 'Asia/Riyadh')::date >= f.follow_on)
     order by f.follow_on limit 50
       for update of f skip locked
  ), claimed as (
    update public.follow_ups f set auto_for = f.person_id || ' ' || f.follow_on
      from due where f.id = due.id returning f.*
  )
  select coalesce(jsonb_agg(public.follow_up_json(c::public.follow_ups)), '[]'::jsonb) into v_rows from claimed c;
  return v_rows;
end;
$$;

-- The alert did not go: the next run tries again.
create or replace function public.dashboard_follow_up_release(p_key text, p_id uuid)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.home_dashboard_check(p_key);
  update public.follow_ups set auto_for = null where id = p_id;
end;
$$;

revoke all on function public.dashboard_follow_ups_claim(text), public.dashboard_follow_up_release(text, uuid) from public;
grant execute on function public.dashboard_follow_ups_claim(text), public.dashboard_follow_up_release(text, uuid) to anon, authenticated;
