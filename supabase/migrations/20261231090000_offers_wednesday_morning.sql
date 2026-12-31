-- The shops publish their new flyers on Tuesday night, so the offers are read
-- once a week, on Wednesday at 8:20 in Riyadh, and the family is told at once.
do $$
declare
  old text := pg_get_functiondef('public.send_offer_alerts(timestamptz)'::regprocedure);
  new text := replace(old, 'extract(hour from here) < 19', 'extract(hour from here) < 8');
begin
  if old = new and position('extract(hour from here) < 8' in old) = 0 then
    raise exception 'send_offer_alerts is not as expected';
  end if;
  execute new;
end $$;

-- The same job name, so this replaces the three daily runs.
select cron.schedule('ss-family-weekly-offers', '20 5 * * 3', $job$
  select net.http_post(
    url     := 'https://fhhecuvtgukcfulynwje.supabase.co/functions/v1/weekly-offers',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000);
$job$);
