-- Exact-time Tue/Wed/Thu publishing, daily analytics sync & weekly learning cron via Supabase pg_cron + pg_net.
-- Paste once into Supabase Dashboard → SQL Editor and run.
-- Schedule:
--   1. Publish fresh post at 10:00 IST (04:30 UTC), Tuesday–Thursday (Tue/Thu industry insights, Wed GitHub project deep-dive).
--   2. Analytics sync at 20:00 IST (14:30 UTC), daily.
--   3. Weekly all-time analysis & prompt learning every Sunday at 20:30 IST (15:00 UTC).
--   4. Weekly GitHub project deep-dive generator every Sunday at 21:00 IST (15:30 UTC) — reserves Wednesday 10:00 IST.
-- Security: <AUTOMATION_API_SECRET> is stored in Supabase Vault (never committed).

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Store or replace secret in Vault cleanly.
do $$
declare
  v_existing_id uuid;
begin
  select id into v_existing_id from vault.secrets where name = 'automation_api_secret' limit 1;
  if v_existing_id is not null then
    perform vault.update_secret(v_existing_id, '<AUTOMATION_API_SECRET>', 'automation_api_secret', 'Shared secret for LinkAdin cron endpoints');
  else
    perform vault.create_secret('<AUTOMATION_API_SECRET>', 'automation_api_secret', 'Shared secret for LinkAdin cron endpoints');
  end if;
end $$;

-- Unschedule existing/legacy jobs cleanly if re-running this script.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'linkadin-publish-0845-ist') then
    perform cron.unschedule('linkadin-publish-0845-ist');
  end if;
  if exists (select 1 from cron.job where jobname = 'linkadin-publish-1000-ist') then
    perform cron.unschedule('linkadin-publish-1000-ist');
  end if;
  if exists (select 1 from cron.job where jobname = 'linkadin-repost-1330-ist') then
    perform cron.unschedule('linkadin-repost-1330-ist');
  end if;
  if exists (select 1 from cron.job where jobname = 'linkadin-repost-1830-ist') then
    perform cron.unschedule('linkadin-repost-1830-ist');
  end if;
  if exists (select 1 from cron.job where jobname = 'linkadin-analytics-2000-ist') then
    perform cron.unschedule('linkadin-analytics-2000-ist');
  end if;
  if exists (select 1 from cron.job where jobname = 'linkadin-learn-weekly') then
    perform cron.unschedule('linkadin-learn-weekly');
  end if;
  if exists (select 1 from cron.job where jobname = 'linkadin-project-spotlight-weekly') then
    perform cron.unschedule('linkadin-project-spotlight-weekly');
  end if;
end $$;

-- 1. Publish fresh post every Tue/Wed/Thu at exactly 10:00 IST (04:30 UTC).
select cron.schedule(
  'linkadin-publish-1000-ist',
  '30 4 * * 2-4',
  $$
  select net.http_get(
    url := '<APP_URL>/api/cron/publish',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'automation_api_secret' limit 1)
    ),
    timeout_milliseconds := 170000
  );
  $$
);

-- 2. Sync analytics daily at 20:00 IST (14:30 UTC).
select cron.schedule(
  'linkadin-analytics-2000-ist',
  '30 14 * * *',
  $$
  select net.http_post(
    url := '<APP_URL>/api/automation/analytics',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-automation-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'automation_api_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);

-- 3. Run weekly all-time performance analysis & prompt learning every Sunday at 20:30 IST (15:00 UTC).
select cron.schedule(
  'linkadin-learn-weekly',
  '0 15 * * 0',
  $$
  select net.http_post(
    url := '<APP_URL>/api/automation/learn',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-automation-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'automation_api_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 170000
  );
  $$
);

-- 4. Draft & schedule weekly GitHub project deep-dive every Sunday at 21:00 IST (15:30 UTC) for Wednesday 10:00 IST.
select cron.schedule(
  'linkadin-project-spotlight-weekly',
  '30 15 * * 0',
  $$
  select net.http_post(
    url := '<APP_URL>/api/automation/project_spotlight',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-automation-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'automation_api_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 170000
  );
  $$
);
