-- Everyone keeps their own offers list, as everyone already sends their own
-- order: nobody else sees it, changes it or is told about it.
update public.offer_watch
   set created_by = (select id from public.users where role = 'head' and is_active order by id limit 1)
 where created_by is null;

drop index if exists public.offer_watch_name_idx;
create unique index if not exists offer_watch_owner_name_idx
  on public.offer_watch (created_by, lower(btrim(name)));

drop policy if exists offer_watch_select on public.offer_watch;
create policy offer_watch_select on public.offer_watch for select to authenticated
  using (public.is_family() and created_by = auth.uid());
drop policy if exists offer_watch_update on public.offer_watch;
create policy offer_watch_update on public.offer_watch for update to authenticated
  using (public.is_family() and created_by = auth.uid());
drop policy if exists offer_watch_delete on public.offer_watch;
create policy offer_watch_delete on public.offer_watch for delete to authenticated
  using (public.is_family() and created_by = auth.uid());

drop policy if exists offer_prices_family on public.offer_prices;
create policy offer_prices_family on public.offer_prices for all to authenticated
  using (public.is_family() and exists
    (select 1 from public.offer_watch w where w.id = watch_id and w.created_by = auth.uid()))
  with check (public.is_family() and exists
    (select 1 from public.offer_watch w where w.id = watch_id and w.created_by = auth.uid()));

-- The message goes to the owner of the list only, no longer to the head as well.
do $$
declare
  old text := pg_get_functiondef('public.send_offer_alerts(timestamptz)'::regprocedure);
  new text := replace(old, 'on u.role = ''head'' or u.id = d.created_by', 'on u.id = d.created_by');
begin
  if old = new and position('join due d on u.id = d.created_by' in old) = 0 then
    raise exception 'send_offer_alerts is not as expected';
  end if;
  execute new;
end $$;
