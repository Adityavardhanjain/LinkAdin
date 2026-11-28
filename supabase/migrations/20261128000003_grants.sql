-- =============================================================================
-- Explicit role grants for Supabase (authenticated + service_role)
-- Ensures PostgREST works with both legacy JWT keys and new sb_publishable_/sb_secret_ keys.
-- RLS policies from 20261128000002_rls.sql remain enforced for authenticated.
-- =============================================================================

grant usage on schema public to authenticated, service_role;

-- Service role (server-only): full access to tables, sequences, and claim_due_schedules.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on function public.claim_due_schedules(uuid, integer) to service_role;

-- Authenticated user (dashboard): CRUD on user-owned tables, constrained by RLS.
do $$
declare
  t text;
begin
  foreach t in array array[
    'user_preferences','content_pillars','style_profiles','writing_samples',
    'research_sources','research_runs','topics','research_dossiers','drafts',
    'draft_revisions','editorial_evaluations','account_registry','hashtag_suggestions',
    'mention_suggestions','publishing_schedule','post_metrics','feedback_events'
  ] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Publishing-critical tables: dashboard can read (and delete published history), server writes.
grant select, delete on public.published_posts to authenticated;
grant select on public.publish_attempts to authenticated;

-- Token-free connection status view (linkedin_connections itself remains service_role only).
grant select on public.linkedin_connection_status to authenticated;
