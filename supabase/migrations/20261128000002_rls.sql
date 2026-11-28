-- =============================================================================
-- Row Level Security
-- Every user-owned table: owner can CRUD their own rows via the anon key + JWT.
-- linkedin_connections: RLS on, NO policies -> only the service role can read it.
-- =============================================================================

do $$
declare
  t text;
begin
  foreach t in array array[
    'user_preferences','content_pillars','style_profiles','writing_samples',
    'research_sources','research_runs','topics','research_dossiers','drafts',
    'draft_revisions','editorial_evaluations','account_registry','hashtag_suggestions',
    'mention_suggestions','publishing_schedule','publish_attempts','published_posts',
    'post_metrics','feedback_events'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format($p$create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))$p$, t || '_select_own', t);
    execute format($p$create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()))$p$, t || '_insert_own', t);
    execute format($p$create policy %I on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))$p$, t || '_update_own', t);
    execute format($p$create policy %I on public.%I for delete to authenticated using (user_id = (select auth.uid()))$p$, t || '_delete_own', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Publishing-critical rows are written by the server (service role) only.
-- The dashboard may read them, but cannot forge a "published" record or attempt log.
drop policy published_posts_insert_own on public.published_posts;
drop policy published_posts_update_own on public.published_posts;
drop policy publish_attempts_insert_own on public.publish_attempts;
drop policy publish_attempts_update_own on public.publish_attempts;
drop policy publish_attempts_delete_own on public.publish_attempts;

-- Tokens: service role only. (RLS is deliberately not FORCEd so the owner-defined
-- status view below can read non-secret columns.)
alter table public.linkedin_connections enable row level security;
revoke all on public.linkedin_connections from anon, authenticated;

-- Safe, token-free view of the connection status for the dashboard.
create or replace view public.linkedin_connection_status
with (security_invoker = false) as
  select user_id, member_urn, member_name, scopes, access_token_expires_at, connected_at
    from public.linkedin_connections
   where user_id = (select auth.uid());
revoke all on public.linkedin_connection_status from anon;
grant select on public.linkedin_connection_status to authenticated;
