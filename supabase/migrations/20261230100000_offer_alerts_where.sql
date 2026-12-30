-- Supabase refuses an UPDATE without a WHERE from its API, which is how the
-- weekly-offers function calls this. Only that line changes.
do $$
declare
  old text := pg_get_functiondef('public.send_offer_alerts(timestamptz)'::regprocedure);
  new text := replace(old, 'set weekly_on = here::date; end if;', 'set weekly_on = here::date where only_row; end if;');
begin
  if old = new and position('where only_row' in old) = 0 then
    raise exception 'send_offer_alerts is not as expected';
  end if;
  execute new;
end $$;
update public.offer_check set ran_at = null where only_row;
