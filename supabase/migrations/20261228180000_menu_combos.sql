-- ============================================================================
-- SS-FAMILY :: combos, a few dishes saved under one name
--
-- Picking a combo adds each of its dishes to the menu as an ordinary dish, so
-- approval, tasks and shopping work as they do for any other.
-- ============================================================================
create table if not exists public.menu_combos (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (btrim(name) <> ''),
  dishes     text[] not null
             check (cardinality(dishes) between 2 and 12 and array_position(dishes, null) is null),
  created_by uuid default auth.uid() references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists menu_combos_name_idx on public.menu_combos (lower(btrim(name)));

alter table public.menu_combos enable row level security;
revoke all on public.menu_combos from anon, authenticated;
grant select, delete on public.menu_combos to authenticated;
grant insert (name, dishes), update (name, dishes) on public.menu_combos to authenticated;

drop policy if exists combos_select on public.menu_combos;
create policy combos_select on public.menu_combos for select to authenticated
  using (public.is_family());
drop policy if exists combos_insert on public.menu_combos;
create policy combos_insert on public.menu_combos for insert to authenticated
  with check (public.is_family() and created_by = auth.uid());
drop policy if exists combos_update on public.menu_combos;
create policy combos_update on public.menu_combos for update to authenticated
  using (public.is_head() or (public.is_family() and created_by = auth.uid()));
drop policy if exists combos_delete on public.menu_combos;
create policy combos_delete on public.menu_combos for delete to authenticated
  using (public.is_head() or (public.is_family() and created_by = auth.uid()));
