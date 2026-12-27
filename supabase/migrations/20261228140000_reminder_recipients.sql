-- ============================================================================
-- SS-FAMILY :: a reminder goes to whoever made it, and to the people they pick
--
-- Only those people see it; only its maker can change or delete it. One whose
-- maker has left the family falls to the head.
-- ============================================================================
alter table public.reminders
  add column if not exists also_notify uuid[] not null default '{}';

-- The three moved over from the calendar were added without a maker.
update public.reminders
   set created_by = (select id from public.users where role = 'head' and is_active order by created_at limit 1)
 where created_by is null;

grant insert (also_notify), update (also_notify) on public.reminders to authenticated;

drop policy if exists reminders_family on public.reminders;
drop policy if exists reminders_select on public.reminders;
create policy reminders_select on public.reminders for select to authenticated
  using (created_by = auth.uid() or auth.uid() = any (also_notify)
         or (created_by is null and public.is_head()));
drop policy if exists reminders_insert on public.reminders;
create policy reminders_insert on public.reminders for insert to authenticated
  with check (public.is_family() and created_by = auth.uid());
drop policy if exists reminders_update on public.reminders;
create policy reminders_update on public.reminders for update to authenticated
  using (public.is_family() and (created_by = auth.uid() or (created_by is null and public.is_head())));
drop policy if exists reminders_delete on public.reminders;
create policy reminders_delete on public.reminders for delete to authenticated
  using (public.is_family() and (created_by = auth.uid() or (created_by is null and public.is_head())));

create or replace function public.send_due_reminders()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  r    public.reminders;
  sent integer := 0;
begin
  for r in select * from public.reminders where next_at <= now() order by next_at for update skip locked loop
    perform public.fn_notify(
      array_append(r.also_notify, r.created_by), 'reminder', '⏰ ' || r.title,
      coalesce(nullif(btrim(r.note), ''), to_char(r.next_at at time zone 'Asia/Riyadh', 'DD Mon, HH12:MI AM')),
      'reminder', r.id, '/reminders');
    update public.reminders
       set last_sent_at = now(), next_at = public.reminder_next(first_at, repeats, now())
     where id = r.id;
    sent := sent + 1;
  end loop;
  return sent;
end $$;
revoke all on function public.send_due_reminders() from public, anon, authenticated;
