-- ============================================================================
-- SS-FAMILY :: this week's supermarket offers, checked against a list
--
-- The family lists what it needs now and what it buys every month (offer_watch). The
-- weekly-offers function reads the published flyers (store_offers) and
-- send_offer_alerts() says which things on the list are on offer.
-- ============================================================================

-- Words a name is compared by: lower case, singular, one spelling per letter,
-- without the Arabic "the". "Tomatoes" and "tomato" come out the same.
create or replace function public.offer_words(p_text text)
returns text[]
language sql immutable set search_path = public
as $$
  select coalesce(array_agg(distinct w), '{}') from (
    select case
             when t ~ '^[a-z]{4,}$' then
               regexp_replace(regexp_replace(regexp_replace(t,
                 'ies$', 'y'), '(o|x|ch|sh|ss)es$', '\1'), '([^s])s$', '\1')
             when length(t) > 4 then regexp_replace(t, '^و?ال', '')
             else t
           end as w
    from regexp_split_to_table(
      translate(lower(coalesce(p_text, '')), 'أإآٱةىکیہھ', 'ااااهيكيهه'),
      '[^a-z0-9\u0621-\u064A\u0671-\u06D3]+') t
    where t <> ''
  ) x
$$;

create table if not exists public.offer_pages (
  url         text primary key,
  store       text not null check (store in ('Panda', 'Bindawood', 'LuLu', 'Danube')),
  title       text not null,
  valid_until date not null,
  items       integer not null default 0,
  checked_at  timestamptz not null default now()
);

create table if not exists public.store_offers (
  id        uuid primary key default gen_random_uuid(),
  page_url  text not null references public.offer_pages (url) on delete cascade,
  name      text not null default '',
  name_ar   text not null default '',
  brand     text,
  price     numeric(10,2) not null check (price > 0),
  old_price numeric(10,2),
  unit       text check (unit in ('kg', 'L', 'pc')),   -- what unit_price is for
  unit_price numeric(12,3),
  words     text[] generated always as
            (public.offer_words(name || ' ' || name_ar || ' ' || coalesce(brand, ''))) stored,
  unique (page_url, name, name_ar)
);

create table if not exists public.offer_watch (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 1 and 80),
  also       text[] not null default '{}' check (cardinality(also) <= 10),      -- other names for it
  not_words  text[] not null default '{}' check (cardinality(not_words) <= 20), -- "noodles" for chicken
  needed     boolean not null default true,     -- to buy now
  monthly    boolean not null default false,    -- bought every month; stays after it is bought
  check (needed or monthly),
  unit       text check (unit in ('kg', 'L', 'pc')),   -- how it is compared; null = as most are sold
  created_by uuid default auth.uid() references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists offer_watch_name_idx on public.offer_watch (lower(btrim(name)));

-- Noon and Keemart print no flyers, so the family writes down what it sees there.
create table if not exists public.offer_prices (
  id         uuid primary key default gen_random_uuid(),
  watch_id   uuid not null references public.offer_watch (id) on delete cascade,
  store      text not null check (store in ('Noon', 'Keemart')),
  price      numeric(10,2) not null check (price > 0),
  size       numeric(10,3) not null check (size > 0),
  unit       text not null check (unit in ('kg', 'L', 'pc')),
  noted_at   timestamptz not null default now(),
  unique (watch_id, store)
);

-- What has been announced already, so nothing is announced twice.
create table if not exists public.offer_alerts (
  watch_id uuid not null references public.offer_watch (id) on delete cascade,
  offer_id uuid not null references public.store_offers (id) on delete cascade,
  primary key (watch_id, offer_id)
);

create table if not exists public.offer_check (
  only_row boolean primary key default true check (only_row),
  ran_at   timestamptz,
  ok_at    timestamptz,
  error    text,
  weekly_on date               -- the Wednesday last summed up
);
insert into public.offer_check default values on conflict do nothing;

-- Everything on the list that is on offer today. The same product in two
-- flyers of one shop at one price is shown once.
create index if not exists store_offers_words_idx on public.store_offers using gin (words);
create index if not exists offer_pages_until_idx on public.offer_pages (valid_until);

create or replace view public.offer_hits with (security_invoker = true) as
with wanted as materialized (       -- each name's words, worked out once
  select w.id, public.offer_words(n) as words
  from public.offer_watch w, unnest(array_append(w.also, w.name)) n
), unwanted as materialized (
  select w.id, public.offer_words(n) as words
  from public.offer_watch w, unnest(w.not_words) n
)
select distinct on (w.id, p.store, o.name, o.name_ar, o.price)
       w.id as watch_id, o.id as offer_id, p.store, o.name, o.name_ar, o.price, o.old_price,
       p.valid_until, p.url as page_url, o.unit, o.unit_price
from wanted w
join public.store_offers o on o.words @> w.words
join public.offer_pages p on p.url = o.page_url
where w.words <> '{}'
  and p.valid_until >= (now() at time zone 'Asia/Riyadh')::date
  and not exists (select 1 from unwanted u where u.id = w.id and u.words <> '{}' and o.words @> u.words)
order by w.id, p.store, o.name, o.name_ar, o.price, p.valid_until desc;

-- The cheapest of each shop for each thing, by the kilo, litre or piece: as
-- the list says, or whichever most of its offers are sold by. A written-down price counts for
-- two weeks.
create or replace view public.offer_best with (security_invoker = true) as
with priced as (
  select watch_id, store, name, name_ar, price, unit, unit_price
  from public.offer_hits where unit_price is not null
  union all
  select watch_id, store, '', '', price, unit, price / size
  from public.offer_prices where noted_at > now() - interval '14 days'
), usual as (
  select distinct on (c.watch_id) c.watch_id, coalesce(w.unit, c.unit) as unit
  from (select watch_id, unit, count(*) as n from priced group by 1, 2) c
  join public.offer_watch w on w.id = c.watch_id
  order by c.watch_id, c.n desc, c.unit
)
select distinct on (p.watch_id, p.store)
       p.watch_id, p.store, p.name, p.name_ar, p.price, p.unit, round(p.unit_price, 3) as unit_price
from priced p join usual u using (watch_id, unit)
order by p.watch_id, p.store, p.unit_price, p.price;

alter table public.offer_prices enable row level security;
alter table public.offer_pages  enable row level security;
alter table public.store_offers enable row level security;
alter table public.offer_watch  enable row level security;
alter table public.offer_alerts enable row level security;
alter table public.offer_check  enable row level security;
revoke all on public.offer_pages, public.store_offers, public.offer_watch, public.offer_alerts,
  public.offer_check, public.offer_prices, public.offer_hits, public.offer_best from anon, authenticated;
grant select on public.offer_pages, public.store_offers, public.offer_check, public.offer_hits,
  public.offer_best to authenticated;
grant select, delete on public.offer_prices to authenticated;
grant insert (watch_id, store, price, size, unit, noted_at),
  update (watch_id, store, price, size, unit, noted_at) on public.offer_prices to authenticated;
grant select, delete on public.offer_watch to authenticated;
grant insert (name, also, not_words, unit, needed, monthly),
  update (name, also, not_words, unit, needed, monthly) on public.offer_watch to authenticated;

drop policy if exists offer_pages_select on public.offer_pages;
create policy offer_pages_select on public.offer_pages for select to authenticated using (public.is_family());
drop policy if exists store_offers_select on public.store_offers;
create policy store_offers_select on public.store_offers for select to authenticated using (public.is_family());
drop policy if exists offer_prices_family on public.offer_prices;
create policy offer_prices_family on public.offer_prices for all to authenticated
  using (public.is_family()) with check (public.is_family());
drop policy if exists offer_check_select on public.offer_check;
create policy offer_check_select on public.offer_check for select to authenticated using (public.is_family());
drop policy if exists offer_watch_select on public.offer_watch;
create policy offer_watch_select on public.offer_watch for select to authenticated using (public.is_family());
drop policy if exists offer_watch_insert on public.offer_watch;
create policy offer_watch_insert on public.offer_watch for insert to authenticated
  with check (public.is_family() and created_by = auth.uid());
drop policy if exists offer_watch_update on public.offer_watch;
create policy offer_watch_update on public.offer_watch for update to authenticated
  using (public.is_family());   -- one shared list: anyone may mark a thing needed or bought
drop policy if exists offer_watch_delete on public.offer_watch;
create policy offer_watch_delete on public.offer_watch for delete to authenticated
  using (public.is_family());

-- Whoever writes a thing down sees its offers on the page at once; only later
-- ones are announced.
create or replace function public.trg_offer_watch_seen()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.offer_alerts (watch_id, offer_id)
  select watch_id, offer_id from public.offer_hits where watch_id = new.id
  on conflict do nothing;
  return null;
end $$;
drop trigger if exists offer_watch_seen on public.offer_watch;
create trigger offer_watch_seen after insert or update of name, also, not_words on public.offer_watch
  for each row execute function public.trg_offer_watch_seen();

create or replace function public.save_offer_page(
  p_url text, p_store text, p_title text, p_valid_until date, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare n integer;
begin
  insert into public.offer_pages (url, store, title, valid_until, items)
  values (p_url, p_store, p_title, p_valid_until, jsonb_array_length(p_items))
  on conflict (url) do update
    set title = excluded.title, valid_until = excluded.valid_until,
        items = excluded.items, checked_at = now();
  insert into public.store_offers (page_url, name, name_ar, brand, price, old_price, unit, unit_price)
  select distinct on (i.name, i.name_ar) p_url, i.name, i.name_ar, i.brand, i.price, i.old_price, i.unit, i.unit_price
  from jsonb_to_recordset(p_items) as i (name text, name_ar text, brand text, price numeric, old_price numeric,
                                       unit text, unit_price numeric)
  order by i.name, i.name_ar, i.price
  on conflict (page_url, name, name_ar) do update
    set price = excluded.price, old_price = excluded.old_price, brand = excluded.brand,
        unit = excluded.unit, unit_price = excluded.unit_price;
  get diagnostics n = row_count;
  return n;
end $$;

-- One message a person, however many things are on offer. It goes to the head
-- and to whoever put the thing on the list, and names the cheapest shop.
--
-- On Wednesday, when the shops change their flyers, everything is compared in
-- one evening message. On other days only new offers are announced.
create or replace function public.send_offer_alerts(p_now timestamptz default now())
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  here   timestamp := p_now at time zone 'Asia/Riyadh';
  weekly boolean := extract(isodow from here) = 3;
  r      record;
  sent   integer := 0;
begin
  if weekly and (extract(hour from here) < 19
                 or exists (select 1 from public.offer_check where weekly_on = here::date)) then
    return 0;
  end if;

  create temp table due on commit drop as
    select w.id, w.name, w.created_by, w.needed,
           coalesce(
             (select b.store || ' SAR ' || trim_scale(b.unit_price)
                     || case b.unit when 'pc' then ' each' else '/' || b.unit end
              from public.offer_best b where b.watch_id = w.id
              order by b.unit_price, b.store limit 1),
             (select string_agg(distinct h.store, ', ') from public.offer_hits h where h.watch_id = w.id)
           ) as best
    from public.offer_watch w
    where exists (select 1 from public.offer_hits h
                  where h.watch_id = w.id
                    and (weekly or not exists (select 1 from public.offer_alerts a
                                               where a.watch_id = h.watch_id and a.offer_id = h.offer_id)));

  for r in
    select u.id, count(*) as things,
           (array_agg(case when d.needed then '🛒 ' else '📋 ' end || d.name || ': ' || d.best
                      order by d.needed desc, d.name))[1:12] as lines
    from public.users u join due d on u.role = 'head' or u.id = d.created_by
    where u.is_active and u.role in ('head', 'member')
    group by u.id
  loop
    perform public.fn_notify(
      array[r.id], 'offer',
      case when weekly then '🏷️ This week''s best prices'
           else '🏷️ New offers on ' || r.things || case when r.things = 1 then ' thing' else ' things' end
                || ' you buy' end,
      array_to_string(r.lines, E'\n') || case when r.things > 12 then E'\n+ ' || (r.things - 12) || ' more' else '' end,
      'offer', null, '/offers');
    sent := sent + 1;
  end loop;

  insert into public.offer_alerts (watch_id, offer_id)
  select watch_id, offer_id from public.offer_hits on conflict do nothing;
  if weekly then update public.offer_check set weekly_on = here::date; end if;
  drop table due;
  delete from public.offer_pages where valid_until < here::date - 30;
  return sent;
end $$;

revoke all on function public.save_offer_page(text, text, text, date, jsonb),
  public.send_offer_alerts(timestamptz), public.trg_offer_watch_seen() from public, anon, authenticated;
grant execute on function public.save_offer_page(text, text, text, date, jsonb),
  public.send_offer_alerts(timestamptz) to service_role;
grant select on public.offer_pages to service_role;
grant select, update on public.offer_check to service_role;

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('guest_added','menu_suggested','menu_approved','menu_changed','task_assigned',
                  'task_due','task_completed','shopping_updated','shopping_purchased',
                  'guest_arriving','system','reminder','offer'));

-- 7:20, 13:20 and 19:20 in Riyadh; the last one on Wednesday compares the shops.
select cron.schedule('ss-family-weekly-offers', '20 4,10,16 * * *', $job$
  select net.http_post(
    url     := 'https://fhhecuvtgukcfulynwje.supabase.co/functions/v1/weekly-offers',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000);
$job$);
