# Architecture

This document describes how the system decides what to write about, how it keeps the writing factual, and how publishing stays safe. Code references point to `src/server/…`.

## Services and stages

Each stage is an independent service exposed as `POST /api/automation/<task>` (for n8n) and as a dashboard action.

| # | Stage | Service | Endpoint | Bounded by |
|---|---|---|---|---|
| 1 | Research collection | `pipeline/collect.ts` → `services/research/connectors/*` | `collect` | `max_items_per_run` per source, 5 concurrent sources, 15 s timeouts |
| 2 | Topic ranking | `pipeline/rank.ts` → `services/scoring` | `rank` | 80 topics, top 10 LLM-assessed |
| 3 | Research & source verification | `pipeline/dossier.ts` → `services/research/{retrieve,evidence}` | `research` | `limit` dossiers (default 3) |
| 4 | Draft generation | `pipeline/generate.ts` → `services/writing` | `generate` | `max_drafts_per_day`, `max_pending_drafts` |
| 5 | Editorial QA | `pipeline/evaluate.ts` → `services/verification` | `evaluate` | 5 drafts per call |
| 6 | Draft delivery | `pipeline/digest.ts` | `digest` | — |
| 7 | Scheduled publication | `pipeline/publish.ts` → `services/publishing/publisher.ts` | `publish` | 3 schedules per run |
| 8 | Logging & analytics | `pipeline/analytics.ts`, `pipeline/learn.ts` | `analytics`, `learn` | 30 posts |

Every run writes a row to `research_runs` with its stats and errors. The Overview page shows today's runs.

## Topic lifecycle

```mermaid
stateDiagram-v2
  [*] --> new: collected
  new --> duplicate: same URL / arXiv id / similar title
  new --> scored: heuristic or below shortlist
  new --> shortlisted: assessed ≥ shortlist threshold, gates ok
  shortlisted --> researching
  researching --> dossier_ready: eligible (≥ threshold + all gates)
  researching --> ineligible: below bar after evidence
  dossier_ready --> drafting --> drafted
  scored --> saved: user
  scored --> rejected: user
```

## Scoring

Each dimension is scored from 0 to 100. Weights are normalised so they sum to 1:

$$\text{score} = \sum_i w_i \cdot d_i$$

| Dimension | Before dossier | After dossier |
|---|---|---|
| novelty | min(60, recency × 0.6), then LLM | LLM |
| research_quality | source credibility (primary 85, reputable 70, community 45; preprint −10), and the LLM may only lower it | **deterministic evidence score** (below) |
| relevance | keyword matches × pillar priority, blended 50/50 with the LLM | same |
| technical_depth | proxy capped at 60, then LLM | LLM |
| discussion_potential | 50, then LLM ("would thoughtful people discuss it", **not** clickbait) | LLM |
| non_repetition | 100 for unrelated content, falling to 0 as similarity to published or drafted content approaches 0.8 | same |

Default weights: research quality 25%, novelty 20%, relevance 20%, technical depth 15%, discussion potential 10%, non-repetition 10%. You can change them in Settings.

**Mandatory gates** are checked separately from the score. A topic is eligible only if **score ≥ threshold (default 80) AND no gate fails**:

- not a duplicate
- LLM-assessed (heuristic-only scores can never be eligible)
- `research_quality ≥ min_research_quality` (default 60)
- the dossier exists and its status is `ready`
- the primary source was retrieved
- at least 2 findings verified against source text, and no more unverified findings than verified ones

Because the gates are separate, a topic with discussion potential of 100 and weak evidence is **not eligible**. The test suite checks this.

## Research quality (post-dossier, deterministic)

Computed in `services/research/evidence.ts → computeResearchQuality`:

| Component | Points |
|---|---|
| Primary page retrieved (primary / reputable / community source) | 45 / 35 / 20 (10 if not retrieved) |
| Verified findings | up to 30 × (verified ÷ total), reaching the full amount at 3 verified findings |
| Each unverified finding | −5 |
| Independent or additional sources retrieved | +10 (1 source) / +15 (2 or more) |
| Links to a primary artifact (when the source itself is secondary) | +10 |
| Preprint | −5 |

The "How research quality was computed" note on each topic page shows this explanation.

## Anti-fabrication model

1. **Retrieval only.** Every URL, date and excerpt comes from an HTTP response, whether a feed, an API or a fetched page. The LLM never supplies URLs.
2. **Quoted findings.** The analyst prompt requires a verbatim quote of at most 40 words for each finding. `verifyQuote` normalises the text and accepts either an exact substring or at least 85% coverage of the quote's word 4-grams (quotes of 6 or more words). Anything else is marked `unverified`.
3. **Writer constraints.** The writer sees findings labelled `[VERIFIED]` or `[UNVERIFIED]` and is told to use only verified ones. It cannot output URLs or hashtags. Sources are appended from the dossier by id.
4. **QA.** Deterministic rules block unknown URLs, first-person experience claims made without personal context, secrets, PII and confidentiality language. A separate LLM evaluator, which can use a different model, checks every claim against the source excerpts. Any claim judged `unsupported` or `contradicted` fails the draft.
5. **One automatic revision.** The draft is rewritten once using the QA issues, then evaluated again. If it still fails, it is held back with reasons and never shown as ready.

## QA score

The overall score is a weighted sum: factual support 30%, value-add 20%, interpretation 15%, style match 15%, originality 10%, clarity 10%. Deterministic signals then cap two of these:

- **style_match** is capped at 100 − 8 per style warning.
- **factual_support** is capped at the share of claims that are actually supported (partial support counts as half).

**QA gates:** `unsupported_claims`, `low_factual_support` (below 75), `fabricated_experience`, `sensitive_information`, `rule_block`, `duplicate_content`, `mere_summary`, `below_threshold`.

**Approving a draft that failed QA.** The UI asks you to confirm that you verified the flagged claims yourself, and records an override event. Two rules cannot be overridden: exceeding 3,000 characters and containing an unknown URL.

## Learning from edits

Approving a draft records `computeEditDiff(generated, approved)` in `feedback_events`. The diff captures removed and added phrases, length ratio, the share of text kept, removed closing questions, emojis, bullets and sentence-length changes. If you edited the draft, the approved text is also saved as a writing sample.

`learn` then does two things:

- **Deterministic:** finds 2–5-word phrases you removed 2 or more times and offers them as avoid-list suggestions.
- **LLM:** distils patterns that recur across edits into at most 12 short rules, each with an evidence count. Disabled rules are remembered so they are not learned again.

Active rules are injected into the writer prompt with high priority.

## Publishing state machine

```mermaid
stateDiagram-v2
  pending_review --> approved: human approves (hash of text+hashtags stored)
  qa_failed --> approved: human approves with explicit acknowledgement
  approved --> pending_review: any edit / hashtag / mention change
  approved --> scheduled: schedule (idempotency key = draft:hash)
  scheduled --> publishing: claim_due_schedules (FOR UPDATE SKIP LOCKED)
  publishing --> published: 201 + x-restli-id
  publishing --> scheduled: 429/409/conn-refused (backoff 5→10 min, max 3)
  publishing --> needs_attention: 5xx / timeout / missing id (post MAY exist)
  publishing --> failed: 400/401/403/422
  needs_attention --> scheduled: human confirms post doesn't exist → retry
  needs_attention --> published: human marks as published
```

**Before calling LinkedIn,** the publisher checks four things:

1. The draft is approved.
2. `contentHash(composeFinalPost(content, acceptedHashtags))` equals the hash stored at approval.
3. No published post has the same hash.
4. No recently published post is 80% or more similar.

**Locks:** a schedule left in `publishing` for more than 15 minutes moves to `needs_attention` and is never retried automatically.

## Data model (summary)

| Table | Purpose |
|---|---|
| `user_preferences` | Weights, thresholds, cadence, timezone; `require_human_approval` is constrained to `true` |
| `content_pillars` | Editable pillars: keywords, priority, target share, default hashtags |
| `style_profiles` | Voice, guidelines, avoid lists, personal context, learned rules |
| `writing_samples` | Your posts and edited approvals used as style references |
| `research_sources` | Connector instances (type, config, credibility) and last status |
| `research_runs` | Audit log of every stage run |
| `topics` | Discovered items: source data, score breakdown, gates, status, your notes |
| `research_dossiers` | Sources (with retrieved excerpts), findings (quote + verified), limitations etc. |
| `drafts` | Current content, generated original, approval hash, status |
| `draft_revisions` | Full revision history, with diff summaries for user edits |
| `editorial_evaluations` | QA results per draft version |
| `account_registry` | People and organisations, LinkedIn URLs, URN plus verification note |
| `hashtag_suggestions` | Suggested hashtags for each draft, with reasons |
| `mention_suggestions` | Suggested mentions for each draft, with reasons and evidence |
| `publishing_schedule` | Scheduled publications; idempotency key unique; one live schedule per draft |
| `publish_attempts` | Every publishing attempt |
| `published_posts` | Published content (unique content hash) |
| `post_metrics` | Metric snapshots; `data_source` is `linkedin_api` or `manual`; null means unavailable |
| `feedback_events` | Saves, rejections, approvals with diffs, learning runs |
| `linkedin_connections` | Encrypted tokens; service role only |
