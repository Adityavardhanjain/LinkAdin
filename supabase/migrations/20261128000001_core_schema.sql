-- =============================================================================
-- LinkedIn Intelligence Agent — core schema
-- Single-user by design, but every row is owned by a user_id so RLS is enforced
-- and the schema can grow to multiple users without redesign.
-- =============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- User preferences (scoring weights, thresholds, cadence)
-- ---------------------------------------------------------------------------
create table public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  timezone text not null default 'Asia/Kolkata',
  eligibility_threshold integer not null default 80 check (eligibility_threshold between 0 and 100),
  shortlist_threshold integer not null default 65 check (shortlist_threshold between 0 and 100),
  min_research_quality integer not null default 60 check (min_research_quality between 0 and 100),
  scoring_weights jsonb not null default '{}'::jsonb,
  max_drafts_per_day integer not null default 2 check (max_drafts_per_day between 0 and 10),
  target_posts_per_week integer not null default 2 check (target_posts_per_week between 0 and 14),
  max_pending_drafts integer not null default 5 check (max_pending_drafts between 0 and 50),
  topic_max_age_days integer not null default 10 check (topic_max_age_days between 1 and 90),
  -- Human approval is mandatory. Column exists so the invariant is explicit and auditable.
  require_human_approval boolean not null default true check (require_human_approval = true),
  default_publish_hour integer not null default 9 check (default_publish_hour between 0 and 23),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger trg_user_preferences_updated before update on public.user_preferences
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Content pillars
-- ---------------------------------------------------------------------------
create table public.content_pillars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slug text not null,
  name text not null,
  description text not null default '',
  keywords text[] not null default '{}',
  default_hashtags text[] not null default '{}',
  -- 1..100: relative priority. Higher = more relevant to the content profile.
  priority integer not null default 50 check (priority between 0 and 100),
  -- Target share of published posts (0..1). Used for mix balancing.
  target_share numeric(4,3) not null default 0.2 check (target_share between 0 and 1),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, slug)
);
create index idx_pillars_user on public.content_pillars(user_id) where active;
create trigger trg_pillars_updated before update on public.content_pillars
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Writing profile & samples
-- ---------------------------------------------------------------------------
create table public.style_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  voice_description text not null default '',
  tone_traits text[] not null default '{}',
  guidelines text[] not null default '{}',
  avoid_phrases text[] not null default '{}',
  avoid_patterns text[] not null default '{}',
  preferred_formats text[] not null default '{}',
  -- Personal facts the writer MAY reference (projects, background). Nothing else may be claimed.
  personal_context text not null default '',
  -- Rules distilled from the user's edits: [{rule, evidence_count, created_at, active}]
  learned_rules jsonb not null default '[]'::jsonb,
  -- Phrases the user repeatedly removed, awaiting acceptance into avoid_phrases
  suggested_avoid_phrases jsonb not null default '[]'::jsonb,
  max_length integer not null default 1800 check (max_length between 300 and 3000),
  emoji_policy text not null default 'none_or_one' check (emoji_policy in ('none','none_or_one','sparing')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger trg_style_updated before update on public.style_profiles
  for each row execute function public.set_updated_at();

create table public.writing_samples (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  content text not null check (length(content) between 20 and 20000),
  kind text not null default 'linkedin_post' check (kind in ('linkedin_post','article','note','approved_draft')),
  pillar_id uuid references public.content_pillars(id) on delete set null,
  use_as_reference boolean not null default true,
  created_at timestamptz not null default now()
);
create index idx_samples_user on public.writing_samples(user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Research sources (modular connectors) and research runs
-- ---------------------------------------------------------------------------
create table public.research_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  connector text not null,              -- key in the connector registry (rss, arxiv, github_releases, hacker_news ...)
  config jsonb not null default '{}'::jsonb,
  pillar_id uuid references public.content_pillars(id) on delete set null,
  -- primary: the originator (lab, agency, paper); reputable: established publication; community: aggregators/forums
  credibility text not null default 'reputable' check (credibility in ('primary','reputable','community')),
  enabled boolean not null default true,
  max_items_per_run integer not null default 15 check (max_items_per_run between 1 and 100),
  last_fetched_at timestamptz,
  last_status text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);
create index idx_sources_user on public.research_sources(user_id) where enabled;
create trigger trg_sources_updated before update on public.research_sources
  for each row execute function public.set_updated_at();

create table public.research_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('collect','rank','dossier','generate','evaluate','publish','analytics','learn')),
  status text not null default 'running' check (status in ('running','succeeded','partial','failed')),
  trigger text not null default 'manual' check (trigger in ('manual','automation')),
  stats jsonb not null default '{}'::jsonb,
  errors jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index idx_runs_user_time on public.research_runs(user_id, started_at desc);

-- ---------------------------------------------------------------------------
-- Topics
-- ---------------------------------------------------------------------------
create table public.topics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id uuid references public.research_sources(id) on delete set null,
  run_id uuid references public.research_runs(id) on delete set null,
  title text not null,
  url text not null,
  canonical_url text not null,
  source_name text not null,
  source_credibility text not null default 'reputable',
  external_id text,
  authors text[] not null default '{}',
  published_at timestamptz,             -- as reported by the source; null if the source did not provide one
  summary text not null default '',     -- excerpt as provided by the source (never generated)
  pillar_id uuid references public.content_pillars(id) on delete set null,
  matched_keywords text[] not null default '{}',
  status text not null default 'new' check (status in (
    'new','scored','shortlisted','researching','dossier_ready','drafting','drafted',
    'saved','rejected','duplicate','ineligible','archived')),
  duplicate_of uuid references public.topics(id) on delete set null,
  duplicate_reason text,
  score_breakdown jsonb not null default '{}'::jsonb,
  total_score numeric(5,2),
  llm_assessed boolean not null default false,
  eligible boolean not null default false,
  gate_failures text[] not null default '{}',
  scoring_rationale text,
  user_notes text not null default '',  -- user-supplied context (e.g. "I built a prototype of this") — the only personal claims allowed
  scored_at timestamptz,
  discovered_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, canonical_url)
);
create index idx_topics_user_status on public.topics(user_id, status, discovered_at desc);
create index idx_topics_user_score on public.topics(user_id, total_score desc nulls last);
create index idx_topics_user_discovered on public.topics(user_id, discovered_at desc);
create trigger trg_topics_updated before update on public.topics
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Research dossiers
-- ---------------------------------------------------------------------------
create table public.research_dossiers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  topic_id uuid not null references public.topics(id) on delete cascade,
  status text not null default 'ready' check (status in ('ready','insufficient_evidence','failed')),
  -- [{id:'S1', url, title, kind:'primary'|'independent'|'discussion'|'reference', origin, fetched, published_at, excerpt}]
  sources jsonb not null default '[]'::jsonb,
  -- [{finding, source_id, quote, quote_verified}]
  key_findings jsonb not null default '[]'::jsonb,
  whats_new text not null default '',
  limitations jsonb not null default '[]'::jsonb,
  counterarguments jsonb not null default '[]'::jsonb,
  implications jsonb not null default '[]'::jsonb,
  claims_requiring_attention jsonb not null default '[]'::jsonb,
  selection_reasoning text not null default '',
  research_quality integer check (research_quality between 0 and 100),
  evidence_stats jsonb not null default '{}'::jsonb,
  model text,
  created_at timestamptz not null default now()
);
create index idx_dossiers_topic on public.research_dossiers(topic_id, created_at desc);
create index idx_dossiers_user on public.research_dossiers(user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Drafts, revisions, evaluations
-- ---------------------------------------------------------------------------
create table public.drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  topic_id uuid references public.topics(id) on delete set null,
  dossier_id uuid references public.research_dossiers(id) on delete set null,
  pillar_id uuid references public.content_pillars(id) on delete set null,
  format text not null default 'technical_insight' check (format in (
    'technical_insight','research_breakdown','project_update','commentary')),
  title text not null default '',
  content text not null,
  generated_content text not null,      -- immutable copy of the first generated version
  source_links jsonb not null default '[]'::jsonb,  -- [{url,title}] taken only from the dossier
  claims jsonb not null default '[]'::jsonb,        -- [{claim, source_id}]
  status text not null default 'pending_review' check (status in (
    'pending_review','qa_failed','approved','scheduled','publishing','published','rejected','archived','failed')),
  quality_score numeric(5,2),
  qa_passed boolean not null default false,
  version integer not null default 1,
  generation_meta jsonb not null default '{}'::jsonb,
  rejection_reason text,
  approved_at timestamptz,
  approved_content_hash text,           -- sha256 of the exact text approved; publishing refuses if content changed
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_drafts_user_status on public.drafts(user_id, status, created_at desc);
create index idx_drafts_topic on public.drafts(topic_id);
create trigger trg_drafts_updated before update on public.drafts
  for each row execute function public.set_updated_at();

create table public.draft_revisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  draft_id uuid not null references public.drafts(id) on delete cascade,
  version integer not null,
  content text not null,
  origin text not null check (origin in ('generated','regenerated','auto_revision','user_edit','approved')),
  diff_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index idx_revisions_draft on public.draft_revisions(draft_id, version desc);

create table public.editorial_evaluations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  draft_id uuid not null references public.drafts(id) on delete cascade,
  draft_version integer not null,
  overall_score numeric(5,2) not null,
  breakdown jsonb not null default '{}'::jsonb,      -- {factual_support, interpretation, value_add, style_match, originality, clarity}
  claim_checks jsonb not null default '[]'::jsonb,   -- [{claim, verdict, source_id, note}]
  rule_findings jsonb not null default '[]'::jsonb,  -- deterministic checks
  issues jsonb not null default '[]'::jsonb,
  gate_failures text[] not null default '{}',
  passed boolean not null default false,
  model text,
  created_at timestamptz not null default now()
);
create index idx_evals_draft on public.editorial_evaluations(draft_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Account registry, hashtag & mention suggestions
-- ---------------------------------------------------------------------------
create table public.account_registry (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  entity_type text not null check (entity_type in ('person','organization')),
  aliases text[] not null default '{}',
  linkedin_url text not null,
  entity_urn text check (entity_urn is null or entity_urn ~ '^urn:li:(person|organization):[A-Za-z0-9_-]+$'),
  urn_verified boolean not null default false,
  urn_verification_note text,
  topics text[] not null default '{}',
  reason text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, linkedin_url),
  check (not urn_verified or entity_urn is not null)
);
create index idx_accounts_user on public.account_registry(user_id) where active;
create trigger trg_accounts_updated before update on public.account_registry
  for each row execute function public.set_updated_at();

create table public.hashtag_suggestions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  draft_id uuid not null references public.drafts(id) on delete cascade,
  tag text not null check (tag ~ '^[A-Za-z][A-Za-z0-9]{1,49}$'),
  reason text not null default '',
  accepted boolean not null default true,
  created_at timestamptz not null default now(),
  unique (draft_id, tag)
);

create table public.mention_suggestions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  draft_id uuid not null references public.drafts(id) on delete cascade,
  account_id uuid not null references public.account_registry(id) on delete cascade,
  reason text not null default '',
  evidence text,                         -- where the account appears in the source material
  accepted boolean not null default false,
  created_at timestamptz not null default now(),
  unique (draft_id, account_id)
);

-- ---------------------------------------------------------------------------
-- Scheduling, publishing, metrics
-- ---------------------------------------------------------------------------
create table public.publishing_schedule (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  draft_id uuid not null references public.drafts(id) on delete cascade,
  scheduled_for timestamptz not null,
  status text not null default 'scheduled' check (status in (
    'scheduled','publishing','published','failed','needs_attention','cancelled')),
  method text not null default 'api' check (method in ('api','manual')),
  idempotency_key text not null,
  attempts integer not null default 0,
  last_error text,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (idempotency_key)
);
-- At most one live schedule per draft
create unique index uq_schedule_active_draft on public.publishing_schedule(draft_id)
  where status in ('scheduled','publishing','needs_attention');
create index idx_schedule_due on public.publishing_schedule(status, scheduled_for);
create trigger trg_schedule_updated before update on public.publishing_schedule
  for each row execute function public.set_updated_at();

create table public.publish_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  schedule_id uuid references public.publishing_schedule(id) on delete set null,
  draft_id uuid references public.drafts(id) on delete set null,
  outcome text not null check (outcome in ('success','retryable_error','permanent_error','ambiguous','blocked')),
  http_status integer,
  error text,
  linkedin_post_urn text,
  created_at timestamptz not null default now()
);
create index idx_attempts_user on public.publish_attempts(user_id, created_at desc);

create table public.published_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  draft_id uuid references public.drafts(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  pillar_id uuid references public.content_pillars(id) on delete set null,
  format text,
  content text not null,
  content_hash text not null,
  method text not null check (method in ('api','manual')),
  linkedin_post_urn text,
  post_url text,
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, content_hash)
);
create unique index uq_published_urn on public.published_posts(linkedin_post_urn) where linkedin_post_urn is not null;
create index idx_published_user_time on public.published_posts(user_id, published_at desc);

create table public.post_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  published_post_id uuid not null references public.published_posts(id) on delete cascade,
  captured_at timestamptz not null default now(),
  -- null = unavailable (never coerce to 0)
  impressions integer check (impressions >= 0),
  members_reached integer check (members_reached >= 0),
  reactions integer check (reactions >= 0),
  comments integer check (comments >= 0),
  reposts integer check (reposts >= 0),
  profile_views integer check (profile_views >= 0),
  data_source text not null check (data_source in ('linkedin_api','manual')),
  notes text
);
create index idx_metrics_post on public.post_metrics(published_post_id, captured_at desc);

-- ---------------------------------------------------------------------------
-- Feedback events (topic/draft decisions, edits) — drives learning
-- ---------------------------------------------------------------------------
create table public.feedback_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in (
    'topic_saved','topic_rejected','draft_approved','draft_rejected','draft_edited','draft_regenerated','rules_learned')),
  topic_id uuid references public.topics(id) on delete set null,
  draft_id uuid references public.drafts(id) on delete set null,
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index idx_feedback_user on public.feedback_events(user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- LinkedIn connection (encrypted tokens). Service-role access ONLY.
-- ---------------------------------------------------------------------------
create table public.linkedin_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  member_urn text not null,
  member_name text,
  scopes text[] not null default '{}',
  access_token_ciphertext text not null,  -- AES-256-GCM, key in TOKEN_ENCRYPTION_KEY (never in the DB)
  refresh_token_ciphertext text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger trg_li_conn_updated before update on public.linkedin_connections
  for each row execute function public.set_updated_at();

-- Atomically claim a due schedule row so concurrent runners never double-publish.
create or replace function public.claim_due_schedules(p_user_id uuid, p_limit integer default 3)
returns setof public.publishing_schedule
language sql security definer set search_path = public as $$
  update public.publishing_schedule s
     set status = 'publishing', locked_at = now(), attempts = s.attempts + 1
   where s.id in (
     select id from public.publishing_schedule
      where user_id = p_user_id
        and status = 'scheduled'
        and method = 'api'
        and scheduled_for <= now()
      order by scheduled_for
      limit p_limit
      for update skip locked)
  returning s.*;
$$;
revoke all on function public.claim_due_schedules(uuid, integer) from public, anon, authenticated;
