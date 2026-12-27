-- ============================================================================
-- SS-FAMILY :: guests <-> Google "Guest calendar", both ways
--
-- The SS Dashboard (dashboard/) already holds the Google connection, so it does
-- the talking: every 3 minutes pg_cron calls its /api/guest-sync, which reads
-- the guests and the calendar, and writes the differences to each side through
-- the functions below. They need the same secret as the dashboard cards
-- (home_dashboard_check, 20261018090000_home_dashboard_metrics.sql).
--
-- After running this file, start the timer once, with the dashboard's address:
--   select public.guest_sync_schedule('https://<dashboard address>');
-- Stop it with:  select cron.unschedule('ss-family-guest-calendar');
-- ============================================================================

alter table public.guests
  -- what both sides last agreed on; null = never compared
  add column if not exists calendar_agreed jsonb,
  -- the visit was first written in Google Calendar: its title there is kept
  add column if not exists calendar_origin boolean not null default false;

-- Calendar entries that need a person to decide.
create table if not exists public.calendar_inbox (
  event_id     text primary key,
  kind         text not null check (kind in ('maybe', 'removed')),
  title        text not null,
  start_date   date not null,
  end_date     date,
  event_time   time,
  link         text,
  guest_id     uuid references public.guests (id) on delete cascade,
  status       text not null default 'waiting' check (status in ('waiting', 'done')),
  created_at   timestamptz not null default now()
);
alter table public.calendar_inbox enable row level security;
revoke all on public.calendar_inbox from public, anon, authenticated;
grant select on public.calendar_inbox to authenticated;
drop policy if exists calendar_inbox_select on public.calendar_inbox;
create policy calendar_inbox_select on public.calendar_inbox
  for select to authenticated using (public.is_family());

-- Events whose guest was removed in the app; the next run removes them in Google.
create table if not exists public.calendar_deletions (
  event_id   text primary key,
  created_at timestamptz not null default now()
);
alter table public.calendar_deletions enable row level security;
revoke all on public.calendar_deletions from public, anon, authenticated;

create table if not exists public.guest_sync_state (
  id         boolean primary key default true check (id),
  started_at timestamptz not null default 'epoch'
);
insert into public.guest_sync_state default values on conflict do nothing;
alter table public.guest_sync_state enable row level security;
revoke all on public.guest_sync_state from public, anon, authenticated;

create or replace function public.trg_guest_calendar_delete()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if old.google_calendar_event_id is not null
     and coalesce(current_setting('app.calendar_gone', true), '') <> 'on' then
    insert into public.calendar_deletions (event_id)
    values (old.google_calendar_event_id) on conflict do nothing;
  end if;
  return null;
end $$;
drop trigger if exists guests_calendar_delete on public.guests;
create trigger guests_calendar_delete
  after delete on public.guests
  for each row execute function public.trg_guest_calendar_delete();

-- ---------------------------------------------------------------------------
-- Start a run: null when another one started under 60 seconds ago.
-- ---------------------------------------------------------------------------
create or replace function public.guest_sync_begin(p_key text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare d date := public.home_dashboard_today();
begin
  perform public.home_dashboard_check(p_key);
  update public.guest_sync_state set started_at = now()
   where started_at < now() - interval '60 seconds';
  if not found then return null; end if;

  return jsonb_build_object(
    'today', d,
    'guests', coalesce((
      select jsonb_agg(to_jsonb(g)) from public.guests g
      where coalesce(g.departure_date, g.arrival_date) >= d
         or (g.google_calendar_event_id is not null
             and coalesce(g.departure_date, g.arrival_date) >= d - 60)), '[]'::jsonb),
    'deletions', coalesce((select jsonb_agg(event_id) from public.calendar_deletions), '[]'::jsonb),
    'inbox', coalesce((select jsonb_agg(event_id) from public.calendar_inbox where kind = 'maybe'), '[]'::jsonb)
  );
end $$;

-- A visit that came from the calendar. Returns the guest already holding the
-- event if there is one, so a repeated call never makes a second guest.
create or replace function public.guest_sync_add(p_key text, p_event text, p_link text, p_guest jsonb, p_agreed jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare v uuid;
begin
  perform public.home_dashboard_check(p_key);
  select id into v from public.guests where google_calendar_event_id = p_event limit 1;
  if v is not null then return v; end if;
  insert into public.guests
    (name, guest_type, arrival_date, departure_date, event_time, male_count, female_count,
     origin_city, google_calendar_event_id, google_calendar_html_link, calendar_origin, calendar_agreed)
  values
    (p_guest->>'name', p_guest->>'guest_type', (p_guest->>'arrival_date')::date,
     (p_guest->>'departure_date')::date, (p_guest->>'event_time')::time, 1, 0,
     null, p_event, p_link, true, p_agreed)
  returning id into v;
  return v;
end $$;

-- Moves or renames a guest to match the calendar and/or records the agreement.
-- p_seen is the guest's updated_at as read: if someone saved the guest since,
-- nothing is written and the next run looks again.
create or replace function public.guest_sync_save(
  p_key text, p_id uuid, p_seen timestamptz, p_event text, p_link text, p_guest jsonb, p_agreed jsonb)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  perform public.home_dashboard_check(p_key);
  update public.guests set
    name           = coalesce(p_guest->>'name', name),
    arrival_date   = coalesce((p_guest->>'arrival_date')::date, arrival_date),
    departure_date = case when p_guest ? 'departure_date' then (p_guest->>'departure_date')::date else departure_date end,
    event_time     = coalesce((p_guest->>'event_time')::time, event_time),
    calendar_agreed = p_agreed,
    google_calendar_event_id = p_event,
    google_calendar_html_link = coalesce(p_link, google_calendar_html_link)
  where id = p_id and (p_guest is null or updated_at = p_seen);
  return found;
end $$;

create or replace function public.guest_sync_ask(p_key text, p_item jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform public.home_dashboard_check(p_key);
  insert into public.calendar_inbox (event_id, kind, title, start_date, end_date, event_time, link, guest_id)
  values (p_item->>'event_id', p_item->>'kind', p_item->>'title', (p_item->>'start_date')::date,
          (p_item->>'end_date')::date, (p_item->>'event_time')::time, p_item->>'link', (p_item->>'guest_id')::uuid)
  on conflict (event_id) do nothing;
end $$;

create or replace function public.guest_sync_deleted(p_key text, p_event text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform public.home_dashboard_check(p_key);
  delete from public.calendar_deletions where event_id = p_event;
  delete from public.calendar_inbox where event_id = p_event;
end $$;

-- ---------------------------------------------------------------------------
-- The family's answer to a waiting entry.
--   maybe:   staying | dinner | ignore      removed: remove (head only) | keep
-- ---------------------------------------------------------------------------
create or replace function public.calendar_inbox_decide(p_event text, p_choice text)
returns void
language plpgsql security definer set search_path = public
as $$
declare i public.calendar_inbox;
begin
  if not public.is_family() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into i from public.calendar_inbox where event_id = p_event and status = 'waiting' for update;
  if not found then return; end if;

  if i.kind = 'maybe' and p_choice in ('staying', 'dinner') then
    insert into public.guests
      (name, guest_type, arrival_date, departure_date, event_time, male_count, female_count,
       origin_city, google_calendar_event_id, google_calendar_html_link, calendar_origin, created_by)
    values (i.title, p_choice, i.start_date, i.end_date, i.event_time, 1, 0, null, i.event_id, i.link, true, auth.uid());
  elsif i.kind = 'removed' and p_choice = 'remove' then
    if not public.is_head() then raise exception 'Only the head of family can remove a guest' using errcode = '42501'; end if;
    perform set_config('app.calendar_gone', 'on', true);
    delete from public.guests where id = i.guest_id;
    perform set_config('app.calendar_gone', 'off', true);
    return;                       -- the entry went with the guest
  elsif not (i.kind = 'maybe' and p_choice = 'ignore' or i.kind = 'removed' and p_choice = 'keep') then
    raise exception 'Unknown choice %', p_choice;
  end if;
  update public.calendar_inbox set status = 'done' where event_id = p_event;
end $$;

revoke all on function public.guest_sync_begin(text), public.guest_sync_add(text, text, text, jsonb, jsonb),
  public.guest_sync_save(text, uuid, timestamptz, text, text, jsonb, jsonb), public.guest_sync_ask(text, jsonb),
  public.guest_sync_deleted(text, text), public.calendar_inbox_decide(text, text) from public, anon, authenticated;
grant execute on function public.guest_sync_begin(text), public.guest_sync_add(text, text, text, jsonb, jsonb),
  public.guest_sync_save(text, uuid, timestamptz, text, text, jsonb, jsonb), public.guest_sync_ask(text, jsonb),
  public.guest_sync_deleted(text, text) to anon, authenticated;
grant execute on function public.calendar_inbox_decide(text, text) to authenticated;

create or replace function public.guest_sync_schedule(p_site text)
returns void
language plpgsql set search_path = public
as $$
begin
  if p_site !~ '^https://[A-Za-z0-9.-]+/?$' then raise exception 'Give the dashboard address, like https://example.vercel.app'; end if;
  perform cron.schedule('ss-family-guest-calendar', '*/3 * * * *', format(
    'select net.http_get(url := %L, timeout_milliseconds := 55000);', rtrim(p_site, '/') || '/api/guest-sync'));
end $$;
revoke all on function public.guest_sync_schedule(text) from public, anon, authenticated;
