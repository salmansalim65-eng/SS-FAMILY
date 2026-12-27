-- The guest calendar job (/api/guest-sync) runs with nobody signed in, so it
-- cannot read dashboard_oauth_tokens. These two functions give it the Google
-- row only, against SS_FAMILY_DASHBOARD_KEY. The key's hash is stored by the
-- dashboard itself the next time the owner opens it (lib/guest-sync.ts).
-- The tokens stay encrypted: TOKEN_ENCRYPTION_KEY never reaches the database.
create table if not exists public.dashboard_job_key (
  id boolean primary key default true check (id),
  key_hash text not null
);
alter table public.dashboard_job_key enable row level security;
revoke all on public.dashboard_job_key from public, anon, authenticated;
grant select, insert, update on public.dashboard_job_key to authenticated;
drop policy if exists "owner full access" on public.dashboard_job_key;
create policy "owner full access" on public.dashboard_job_key
  for all to authenticated using (public.is_dashboard_owner()) with check (public.is_dashboard_owner());

create or replace function public.dashboard_job_google(p_key text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if p_key is null or not exists (select 1 from public.dashboard_job_key
      where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')) then
    raise exception 'job key is not valid' using errcode = '42501';
  end if;
  return (select jsonb_build_object('refresh_token_enc', refresh_token_enc, 'access_token_enc', access_token_enc,
                                    'access_expires_at', access_expires_at)
          from public.dashboard_oauth_tokens where provider = 'google');
end $$;

create or replace function public.dashboard_job_google_save(p_key text, p_access_enc text, p_expires timestamptz, p_refresh_enc text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if p_key is null or not exists (select 1 from public.dashboard_job_key
      where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')) then
    raise exception 'job key is not valid' using errcode = '42501';
  end if;
  update public.dashboard_oauth_tokens
     set access_token_enc = p_access_enc, access_expires_at = p_expires,
         refresh_token_enc = coalesce(p_refresh_enc, refresh_token_enc)
   where provider = 'google';
end $$;

revoke all on function public.dashboard_job_google(text), public.dashboard_job_google_save(text, text, timestamptz, text) from public, authenticated;
grant execute on function public.dashboard_job_google(text), public.dashboard_job_google_save(text, text, timestamptz, text) to anon;
