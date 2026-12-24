-- The emails SS has already used, offered as he types in "Assign by email" and
-- "Share" on the dashboard (SS, 24/12/2026: enter an email once, then it comes
-- up by itself). Everyone in his workspaces and projects, and those he invited.
-- Adds only: one function, reads only.
create or replace function public.dashboard_known_emails(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me uuid := public.home_dashboard_owner();
begin
  perform public.home_dashboard_check(p_key);
  return coalesce((
    select jsonb_agg(jsonb_build_object('email', x.email, 'name', x.name) order by lower(coalesce(nullif(x.name, ''), x.email)))
      from (
        select distinct on (e.email) e.email, e.name
          from (
            select lower(pr.email) as email, coalesce(pr.full_name, '') as name
              from public.profiles pr
             where pr.id <> v_me
               and (exists (select 1 from public.workspace_members a join public.workspace_members b on b.workspace_id = a.workspace_id
                             where a.user_id = v_me and b.user_id = pr.id)
                 or exists (select 1 from public.project_members a join public.project_members b on b.project_id = a.project_id
                             where a.user_id = v_me and b.user_id = pr.id))
            union all
            select lower(i.email), '' from public.invitations i where i.invited_by = v_me
            union all
            select lower(pa.email), '' from public.pending_assignments pa where pa.invited_by = v_me
          ) e
         order by e.email, e.name desc
      ) x), '[]'::jsonb);
end;
$$;
revoke all on function public.dashboard_known_emails(text) from public;
grant execute on function public.dashboard_known_emails(text) to anon, authenticated;
