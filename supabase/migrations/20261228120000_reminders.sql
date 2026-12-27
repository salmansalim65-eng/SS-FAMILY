-- ============================================================================
-- SS-FAMILY :: reminders the family writes itself (medicine, bills, a call)
--
-- When one falls due every head and member is notified: in the app, and on
-- their phone through the push queue. The driver neither sees nor gets them.
--
-- A repeat is always counted from first_at on the Riyadh clock, so a monthly
-- reminder set for the 31st comes on the last day of a short month and goes
-- back to the 31st afterwards. Stop the timer with:
--   select cron.unschedule('ss-family-reminders');
-- ============================================================================
create table if not exists public.reminders (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(btrim(title)) between 1 and 200),
  note        text check (length(note) <= 1000),
  first_at    timestamptz not null,           -- what the person chose
  repeats     text not null default 'none'
              check (repeats in ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  next_at     timestamptz,                    -- null = nothing left to send
  last_sent_at timestamptz,
  created_by  uuid default auth.uid() references public.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists reminders_next_idx on public.reminders (next_at) where next_at is not null;

-- The first time in the series that is later than p_after.
create or replace function public.reminder_next(p_first timestamptz, p_repeats text, p_after timestamptz)
returns timestamptz
language plpgsql stable set search_path = public
as $$
declare
  f    timestamp := p_first at time zone 'Asia/Riyadh';
  a    timestamp := p_after at time zone 'Asia/Riyadh';
  step interval;
  n    integer;
begin
  if p_first > p_after then return p_first; end if;
  if p_repeats = 'none' then return null; end if;
  if p_repeats in ('daily', 'weekly') then
    step := case p_repeats when 'daily' then interval '1 day' else interval '7 days' end;
    n := floor(extract(epoch from a - f) / extract(epoch from step))::integer;
  else
    step := case p_repeats when 'monthly' then interval '1 month' else interval '1 year' end;
    n := (extract(year from a) - extract(year from f))::integer;
    if p_repeats = 'monthly' then
      n := n * 12 + (extract(month from a) - extract(month from f))::integer;
    end if;
    n := greatest(n - 1, 0);
  end if;
  while f + step * n <= a loop n := n + 1; end loop;
  return (f + step * n) at time zone 'Asia/Riyadh';
end $$;

create or replace function public.trg_reminder_schedule()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if tg_op = 'INSERT' or new.first_at is distinct from old.first_at or new.repeats is distinct from old.repeats then
    -- A repeat that starts in the past waits for its next turn; a single
    -- reminder whose minute has just gone is still sent.
    new.next_at := case when new.repeats = 'none' then new.first_at
                        else public.reminder_next(new.first_at, new.repeats, now() - interval '2 minutes') end;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists reminders_schedule on public.reminders;
create trigger reminders_schedule before insert or update on public.reminders
  for each row execute function public.trg_reminder_schedule();

alter table public.reminders enable row level security;
revoke all on public.reminders from public, anon, authenticated;
grant select, delete on public.reminders to authenticated;
grant insert (title, note, first_at, repeats), update (title, note, first_at, repeats)
  on public.reminders to authenticated;
drop policy if exists reminders_family on public.reminders;
create policy reminders_family on public.reminders
  for all to authenticated using (public.is_family()) with check (public.is_family());

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('guest_added','menu_suggested','menu_approved','menu_changed','task_assigned',
                  'task_due','task_completed','shopping_updated','shopping_purchased',
                  'guest_arriving','system','reminder'));

-- Sends what is due. After an outage each reminder goes out once, not once per
-- missed day.
create or replace function public.send_due_reminders()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  r      public.reminders;
  family uuid[] := array(select id from public.users where role in ('head', 'member') and is_active);
  sent   integer := 0;
begin
  for r in select * from public.reminders where next_at <= now() order by next_at for update skip locked loop
    perform public.fn_notify(
      family, 'reminder', '⏰ ' || r.title,
      coalesce(nullif(btrim(r.note), ''), to_char(r.next_at at time zone 'Asia/Riyadh', 'DD Mon, HH12:MI AM')),
      'reminder', r.id, '/reminders');
    update public.reminders
       set last_sent_at = now(), next_at = public.reminder_next(first_at, repeats, now())
     where id = r.id;
    sent := sent + 1;
  end loop;
  return sent;
end $$;
revoke all on function public.send_due_reminders(), public.trg_reminder_schedule(),
  public.reminder_next(timestamptz, text, timestamptz) from public, anon, authenticated;
-- The trigger runs as the person saving, so it needs this one (dates in, date out).
grant execute on function public.reminder_next(timestamptz, text, timestamptz) to authenticated;

select cron.schedule('ss-family-reminders', '* * * * *', 'select public.send_due_reminders();');
