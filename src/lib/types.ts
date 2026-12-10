/** Domain types mirroring the Supabase schema (see supabase/migrations). */

export type Credibility = "primary" | "reputable" | "community";

export type TopicStatus =
  | "new"
  | "scored"
  | "shortlisted"
  | "researching"
  | "dossier_ready"
  | "drafting"
  | "drafted"
  | "saved"
  | "rejected"
  | "duplicate"
  | "ineligible"
  | "archived";

export type DraftStatus =
  | "pending_review"
  | "qa_failed"
  | "approved"
  | "scheduled"
  | "publishing"
  | "published"
  | "rejected"
  | "archived"
  | "failed";

export type PostFormat = "technical_insight" | "research_breakdown" | "project_update" | "commentary";

export const POST_FORMATS: { value: PostFormat; label: string; description: string }[] = [
  { value: "technical_insight", label: "Technical insight", description: "One sharp idea, explained well, with evidence." },
  { value: "research_breakdown", label: "Research breakdown", description: "What a paper/result shows, how, and what it does not show." },
  { value: "project_update", label: "Project update", description: "Only for work you have described in your personal context or topic notes." },
  { value: "commentary", label: "Commentary", description: "A reasoned take on a development and its implications." },
];

export interface ScoringWeights {
  novelty: number;
  research_quality: number;
  relevance: number;
  technical_depth: number;
  discussion_potential: number;
  non_repetition: number;
}

export type ScoreDimension = keyof ScoringWeights;

export interface UserPreferences {
  user_id: string;
  timezone: string;
  eligibility_threshold: number;
  shortlist_threshold: number;
  min_research_quality: number;
  scoring_weights: Partial<ScoringWeights>;
  max_drafts_per_day: number;
  target_posts_per_week: number;
  max_pending_drafts: number;
  topic_max_age_days: number;
  require_human_approval: boolean;
  default_publish_hour: number;
}

export interface ContentPillar {
  id: string;
  user_id: string;
  slug: string;
  name: string;
  description: string;
  keywords: string[];
  default_hashtags: string[];
  priority: number;
  target_share: number;
  active: boolean;
  sort_order: number;
}

export interface LearnedRule {
  rule: string;
  evidence_count: number;
  created_at: string;
  active: boolean;
}

export interface SuggestedAvoidPhrase {
  phrase: string;
  count: number;
}

export interface StyleProfile {
  user_id: string;
  voice_description: string;
  tone_traits: string[];
  guidelines: string[];
  avoid_phrases: string[];
  avoid_patterns: string[];
  preferred_formats: PostFormat[];
  personal_context: string;
  learned_rules: LearnedRule[];
  suggested_avoid_phrases: SuggestedAvoidPhrase[];
  max_length: number;
  emoji_policy: "none" | "none_or_one" | "sparing";
  version: number;
}

export interface WritingSample {
  id: string;
  user_id: string;
  title: string;
  content: string;
  kind: "linkedin_post" | "article" | "note" | "approved_draft";
  pillar_id: string | null;
  use_as_reference: boolean;
  created_at: string;
}

export interface ResearchSource {
  id: string;
  user_id: string;
  name: string;
  connector: string;
  config: Record<string, unknown>;
  pillar_id: string | null;
  credibility: Credibility;
  enabled: boolean;
  max_items_per_run: number;
  last_fetched_at: string | null;
  last_status: string | null;
  last_error: string | null;
}

export interface ScoreBreakdown {
  dimensions: Partial<Record<ScoreDimension, number>>;
  weights: ScoringWeights;
  signals?: Record<string, unknown>;
  assessed_by_llm?: boolean;
  phase?: "prescore" | "assessed" | "post_dossier";
}

export interface Topic {
  id: string;
  user_id: string;
  source_id: string | null;
  title: string;
  url: string;
  canonical_url: string;
  source_name: string;
  source_credibility: Credibility;
  external_id: string | null;
  authors: string[];
  published_at: string | null;
  summary: string;
  pillar_id: string | null;
  matched_keywords: string[];
  status: TopicStatus;
  duplicate_of: string | null;
  duplicate_reason: string | null;
  score_breakdown: ScoreBreakdown | Record<string, never>;
  total_score: number | null;
  llm_assessed: boolean;
  eligible: boolean;
  gate_failures: string[];
  scoring_rationale: string | null;
  user_notes: string;
  scored_at: string | null;
  discovered_at: string;
}

export type DossierSourceKind = "primary" | "independent" | "discussion" | "reference";

export interface DossierCandidateImage {
  url: string;
  alt: string;
  source: "og" | "twitter" | "figure";
  width?: number;
  height?: number;
}

export interface DossierSource {
  id: string; // S1, S2...
  url: string;
  title: string;
  kind: DossierSourceKind;
  origin: string; // how it was found (e.g. "topic source", "linked from primary", "hn_algolia")
  fetched: boolean;
  published_at: string | null;
  excerpt: string; // trimmed retrieved text (only text actually fetched)
  image_url?: string | null;
  image_alt?: string | null;
  candidate_images?: DossierCandidateImage[];
}

export interface KeyFinding {
  finding: string;
  source_id: string;
  quote: string;
  quote_verified: boolean;
}

export interface DossierPoint {
  point: string;
  source_id: string | null;
  quote: string | null;
  quote_verified: boolean;
  inferred: boolean; // true = analytical inference, not stated by a source
}

export interface ResearchDossier {
  id: string;
  user_id: string;
  topic_id: string;
  status: "ready" | "insufficient_evidence" | "failed";
  sources: DossierSource[];
  key_findings: KeyFinding[];
  whats_new: string;
  limitations: DossierPoint[];
  counterarguments: DossierPoint[];
  implications: DossierPoint[];
  claims_requiring_attention: { claim: string; reason: string }[];
  selection_reasoning: string;
  research_quality: number | null;
  evidence_stats: Record<string, number>;
  model: string | null;
  created_at: string;
}

export interface DraftClaim {
  claim: string;
  source_id: string | null;
}

export interface Draft {
  id: string;
  user_id: string;
  topic_id: string | null;
  dossier_id: string | null;
  pillar_id: string | null;
  format: PostFormat;
  title: string;
  content: string;
  generated_content: string;
  image_url: string | null;
  image_alt: string | null;
  source_links: { url: string; title: string }[];
  claims: DraftClaim[];
  status: DraftStatus;
  quality_score: number | null;
  qa_passed: boolean;
  version: number;
  generation_meta: Record<string, unknown>;
  rejection_reason: string | null;
  approved_at: string | null;
  approved_content_hash: string | null;
  created_at: string;
  updated_at: string;
}

export type ClaimVerdict = "supported" | "partially_supported" | "unsupported" | "contradicted" | "opinion";

export interface ClaimCheck {
  claim: string;
  verdict: ClaimVerdict;
  source_id: string | null;
  note: string;
}

export type RuleSeverity = "block" | "warn" | "info";

export interface RuleFinding {
  rule: string;
  severity: RuleSeverity;
  message: string;
  excerpt?: string;
}

export interface EvaluationBreakdown {
  factual_support: number;
  interpretation: number;
  value_add: number;
  style_match: number;
  originality: number;
  clarity: number;
}

export interface EditorialEvaluation {
  id: string;
  draft_id: string;
  draft_version: number;
  overall_score: number;
  breakdown: EvaluationBreakdown;
  claim_checks: ClaimCheck[];
  rule_findings: RuleFinding[];
  issues: string[];
  gate_failures: string[];
  passed: boolean;
  model: string | null;
  created_at: string;
}

export interface AccountRegistryEntry {
  id: string;
  user_id: string;
  name: string;
  entity_type: "person" | "organization";
  aliases: string[];
  linkedin_url: string;
  entity_urn: string | null;
  urn_verified: boolean;
  urn_verification_note: string | null;
  topics: string[];
  reason: string;
  active: boolean;
}

export interface HashtagSuggestion {
  id: string;
  draft_id: string;
  tag: string;
  reason: string;
  accepted: boolean;
}

export interface MentionSuggestion {
  id: string;
  draft_id: string;
  account_id: string;
  reason: string;
  evidence: string | null;
  accepted: boolean;
}

export interface PublishingScheduleRow {
  id: string;
  user_id: string;
  draft_id: string;
  scheduled_for: string;
  status: "scheduled" | "publishing" | "published" | "failed" | "needs_attention" | "cancelled";
  method: "api" | "manual";
  idempotency_key: string;
  attempts: number;
  last_error: string | null;
  locked_at: string | null;
}

export interface PublishedPost {
  id: string;
  user_id: string;
  draft_id: string | null;
  topic_id: string | null;
  pillar_id: string | null;
  format: PostFormat | null;
  content: string;
  content_hash: string;
  method: "api" | "manual";
  linkedin_post_urn: string | null;
  post_url: string | null;
  published_at: string;
}

export interface PostMetrics {
  id: string;
  published_post_id: string;
  captured_at: string;
  impressions: number | null;
  members_reached: number | null;
  reactions: number | null;
  comments: number | null;
  reposts: number | null;
  profile_views: number | null;
  data_source: "linkedin_api" | "manual";
  notes: string | null;
}

export interface ResearchRun {
  id: string;
  kind: "collect" | "rank" | "dossier" | "generate" | "evaluate" | "publish" | "analytics" | "learn";
  status: "running" | "succeeded" | "partial" | "failed";
  trigger: "manual" | "automation";
  stats: Record<string, unknown>;
  errors: string[];
  started_at: string;
  finished_at: string | null;
}
