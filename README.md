# Editorial Desk — Personal LinkedIn Intelligence & Publishing Agent

A private research and editorial system. It reads legitimate sources every day, works out which developments are worth discussing, builds a verified research dossier, writes posts in **your** voice, checks every claim against the sources, and helps you publish consistently. Nothing is published without your approval.

It is built to be comfortable producing **zero posts** on a given day. Two excellent posts a week beat seven mediocre ones.

```mermaid
flowchart LR
  S[Sources<br/>RSS · arXiv · GitHub · HN] --> C[1 Collect]
  C --> R[2 Rank<br/>heuristics + LLM]
  R --> D[3 Research<br/>dossier + quote verification]
  D --> G[4 Draft<br/>style profile]
  G --> Q[5 QA<br/>rules + LLM fact-check]
  Q --> H{{You review<br/>edit · approve}}
  H --> P[7 Publish<br/>LinkedIn Posts API]
  P --> L[8 Log + analytics]
  H -. edits .-> W[Style learning]
  W -.-> G
```

---

## Contents

1. [What's in the box](#whats-in-the-box)
2. [Architecture](#architecture)
3. [Setup](#setup)
   - [Supabase](#1-supabase)
   - [Environment variables](#2-environment-variables)
   - [LLM provider](#3-llm-provider)
   - [LinkedIn OAuth (optional at first)](#4-linkedin-oauth)
   - [n8n automation](#5-n8n-automation)
   - [Deploy to Vercel](#6-deploy-to-vercel)
4. [Daily workflow](#daily-workflow)
5. [Safety and quality guarantees](#safety-and-quality-guarantees)
6. [Extending](#extending)
7. [Testing](#testing)
8. [Known limitations and pending items](#known-limitations-and-pending-items)
9. [Troubleshooting](#troubleshooting)

---

## What's in the box

| Area | What it does |
| --- | --- |
| **Research engine** | Modular connectors for RSS, RSS 1.0 and Atom feeds, the arXiv API, GitHub releases and Hacker News (via Algolia). It ships with 29 seed sources (25 enabled by default), each checked live to resolve and parse: arXiv, Google Research, DeepMind, OpenAI, Hugging Face, BAIR, NASA, ESA, SpaceNews, Quanta, Nature and others. You add more sources from the dashboard without touching code. |
| **Dedup** | Canonical URLs (strips tracking parameters; every arXiv URL variant maps to `abs/<id>`), title similarity and body shingles, checked against previous topics and published posts. |
| **Topic scoring** | Six weighted dimensions you can adjust: novelty, research quality, relevance, technical depth, discussion potential and non-repetition. The eligibility threshold defaults to **80**, and there are **mandatory gates** that the score cannot override. |
| **Research dossier** | Retrieves the primary page, linked primary artifacts (papers, repos, official pages), independent coverage and community discussion. Every finding must quote the source, and each quote is **verified against the retrieved text**. Research quality is then computed deterministically from what was actually retrieved. |
| **Writing engine** | Writes from your voice description, guidelines, avoid list, writing samples, your personal context and rules learned from your edits. Supports four formats. Links come only from dossier sources. |
| **Editorial QA** | Deterministic checks: avoided phrases, generic hooks and closings, emojis, bullets, fabricated experience, unknown URLs, secrets and PII, length. An independent LLM then fact-checks each claim. Drafts that fail are held back, with the reasons shown. |
| **Hashtags & mentions** | 2–4 hashtags, each with a reason. A verified account registry; mentions are suggested only when the account appears in the source material, and become real LinkedIn mentions only if their URN is verified. |
| **Dashboard** | Overview, Research Feed, Editorial Workspace, Calendar, Writing Profile, Sources, Account Registry, Analytics and Settings. |
| **Publishing** | Official Posts API with OAuth 2.0. Tokens are stored AES-256-GCM encrypted. Approval is bound to a content hash, duplicates are prevented, ambiguous failures are never retried blindly, and every attempt is logged. A manual copy-and-mark-published workflow covers the case where API access is not configured. |
| **Automation** | Nine importable n8n workflows (`n8n/workflows`) call bounded, authenticated endpoints. |
| **Analytics** | Pulled from the LinkedIn API when `r_member_postAnalytics` has been granted; otherwise entered manually. Every number is labelled with its source, and missing values are shown as missing, never as zero. |

## Architecture

```
src/
  app/                      Next.js App Router
    (dashboard)/            Overview, research, editorial, calendar, profile, sources, accounts, analytics, settings
    actions/                Server actions (thin wrappers around pipeline services)
    api/automation/[task]   n8n endpoints: collect | rank | research | generate | evaluate | digest | publish | analytics | learn
    api/linkedin/           OAuth connect + callback
    auth/                   Supabase auth callback / sign-out
  server/
    services/               Pure, independently testable domain services
      research/             connectors/ (registry), extract, retrieve, evidence (quote verification)
      dedup/                canonical URLs, similarity, repetition
      scoring/              weights, heuristics, gates, eligibility, drafting selection
      writing/              prompts, edit-diff (learning)
      verification/         deterministic rules, LLM evaluation aggregation
      hashtags-mentions/    sanitisation, registry matching
      publishing/           LinkedIn client, little-text composer, publisher (DI), token vault
    pipeline/               DB-backed orchestration of each stage (collect, rank, dossier, generate, evaluate, editorial, publish, analytics, learn, digest)
    llm/                    Provider-agnostic LLM client (OpenAI, Anthropic, Gemini, any OpenAI-compatible endpoint)
  lib/                      env, Supabase clients, crypto, http, text, dates, types
supabase/migrations/        Schema, indexes, RLS
n8n/workflows/              Importable workflow JSON
tests/                      Vitest suites (+ optional live checks)
docs/                       ARCHITECTURE.md, N8N.md
```

Each stage is a separate service with its own endpoint, so n8n (or you, from the dashboard) can run any stage on its own. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the scoring formula, gates, verification model and publishing state machine.

**Dependencies.** The runtime dependencies are Next.js, React, `@supabase/supabase-js`, `@supabase/ssr`, `zod`, `fast-xml-parser` and `server-only`. The LLM and LinkedIn clients use plain `fetch`, with no SDKs.

---

## Setup

Prerequisites: Node.js ≥ 20.9, a free Supabase project, an API key for an LLM provider, and optionally n8n and a LinkedIn developer app.

```bash
npm install
cp .env.example .env.local   # fill in values (see below)
npm run dev                  # http://localhost:3000
```

### 1. Supabase

1. Create a project at [supabase.com](https://supabase.com). The free tier is enough.
2. **Run the migrations**, in order. Choose one:
   - In the **SQL Editor**, paste and run `supabase/migrations/20261128000001_core_schema.sql`, then `20261128000002_rls.sql`.
   - Or with the Supabase CLI: `supabase link --project-ref <ref>` then `supabase db push`.
3. **Auth settings** (Authentication → Providers / URL Configuration):
   - Keep the **Email** provider enabled. **Disable "Allow new users to sign up"**, because this is a single-user app.
   - Set **Site URL** to your app URL, and add `http://localhost:3000/auth/callback` and `https://<your-app>/auth/callback` to the **Redirect URLs**.
4. **Create your user** under Authentication → Users → *Add user*, with your email and a password (or use the magic link). Copy the user's **UID** into `OWNER_USER_ID`, and put your email in `ALLOWED_EMAILS`.
5. From Project Settings → API, copy the **Project URL**, the **anon key** and the **service_role key**. The service-role key stays server-side and must **never** have a `NEXT_PUBLIC_` prefix.

On your first sign-in, the app seeds your preferences, the five content pillars, your writing profile and the seed sources. You can edit all of them.

**Security model**

- Every table has RLS enabled. The `authenticated` role can only read and write its own rows (`user_id = auth.uid()`), and `anon` has no access.
- `linkedin_connections` holds the encrypted tokens. It has **no policies at all**, so only the service role can read it. The dashboard sees only a token-free status.
- `published_posts` and `publish_attempts` are read-only to the dashboard. Only the server can write them, so a "published" record cannot be forged from the browser.
- Automation endpoints authenticate with `AUTOMATION_API_SECRET`, compared in constant time, and act only on `OWNER_USER_ID`.

### 2. Environment variables

See [`.env.example`](.env.example) for the full annotated list. The essentials:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser/session client |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only: automation and the token vault |
| `OWNER_USER_ID`, `ALLOWED_EMAILS` | Single-user ownership and sign-in allow-list (sign-in fails closed if the list is empty) |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`. Encrypts the LinkedIn tokens |
| `AUTOMATION_API_SECRET` | `openssl rand -hex 32`. Sent by n8n as `x-automation-secret` |
| `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` | Required for the AI stages |
| `LINKEDIN_*` | Optional. Publishing stays in "pending" mode until these are set |
| `GITHUB_TOKEN` | Optional. Raises the GitHub API rate limit |

`GET /api/health` reports which integrations are configured. It returns booleans only, never values.

### 3. LLM provider

You can use any of these providers. The model is always set explicitly; there is no hidden default.

```bash
# OpenAI
LLM_PROVIDER=openai          LLM_API_KEY=sk-...        LLM_MODEL=<model id>
# Anthropic
LLM_PROVIDER=anthropic       LLM_API_KEY=sk-ant-...    LLM_MODEL=<model id>
# Google Gemini
LLM_PROVIDER=gemini          LLM_API_KEY=AIza...       LLM_MODEL=<model id>
# Any OpenAI-compatible endpoint (OpenRouter, Groq, Together, local Ollama…)
LLM_PROVIDER=openai_compatible LLM_BASE_URL=https://openrouter.ai/api/v1 LLM_API_KEY=... LLM_MODEL=<model id>
```

- `LLM_MODEL_WRITER` and `LLM_MODEL_EVALUATOR` let you use separate models for drafting and editorial QA. **Recommended:** set `LLM_MODEL_WRITER` to a stronger prose model than `LLM_MODEL_EVALUATOR`, and keep the two models distinct so `style_match` and claim checks are not the writer grading its own output. `GET /api/health` emits a warning in `warnings` (and `configured.distinctWriterEvaluator: false`) when they resolve to the same model, and `purpose: "writer"` calls never silently fail over to weaker fallback models.
- Set `LLM_SUPPORTS_TEMPERATURE=false` for reasoning models that reject the `temperature` parameter.
- Cost stays bounded: ranking assesses only the top ~10 topics per run, dossiers are built for ~2–3 topics per run, and drafting is capped by `max_drafts_per_day`.

### 4. LinkedIn OAuth

Until this step is done, the app runs in **draft/export mode**. You approve a draft, copy the final text, post it on LinkedIn yourself, then click **Mark as published**. Everything else works the same.

1. Create an app at [linkedin.com/developers/apps](https://www.linkedin.com/developers/apps). It must be associated with a LinkedIn Page; you can create a simple one.
2. Under **Products**, request:
   - **Sign In with LinkedIn using OpenID Connect**. This gives the `openid` and `profile` scopes and is used for member identity via `GET https://api.linkedin.com/v2/userinfo`.
   - **Share on LinkedIn**. This gives `w_member_social`, which allows posting as yourself via `POST https://api.linkedin.com/rest/posts`.
3. Under **Auth**, add the authorized redirect URL. It must match exactly: `https://<your-app>/api/linkedin/callback` (and `http://localhost:3000/api/linkedin/callback` for local development).
4. Set these variables:
   ```bash
   LINKEDIN_CLIENT_ID=...
   LINKEDIN_CLIENT_SECRET=...
   LINKEDIN_REDIRECT_URI=https://<your-app>/api/linkedin/callback
   LINKEDIN_SCOPES=openid profile w_member_social
   LINKEDIN_API_VERSION=202611   # YYYYMM. Check the LinkedIn versioning page; versions are supported for at least a year
   ```
5. In the dashboard, open **Settings → Connect LinkedIn**.

**Facts verified against Microsoft Learn (November 2026):**
- Posts are created with `POST /rest/posts`, using the headers `LinkedIn-Version: YYYYMM` and `X-Restli-Protocol-Version: 2.0.0`. A successful call returns `201`, and the post URN is in the `x-restli-id` header.
- The `commentary` field uses LinkedIn's **little text format**. All reserved characters `| { } @ [ ] ( ) < > # \ * _ ~` must be escaped. Hashtags use `{hashtag|\#|Tag}` and mentions use `@[Name](urn:li:organization:123)`. Plain-text "@Name" does **not** create a tag. The composer in `src/server/services/publishing/compose.ts` implements this.
- Member access tokens are short-lived (60 days). Programmatic **refresh tokens are only issued to approved partners**. When a token expires, the dashboard warns you and you reconnect. The app refreshes automatically only if LinkedIn issued a refresh token.
- **Analytics** (`GET /rest/memberCreatorPostAnalytics`) need the `r_member_postAnalytics` permission, which is not part of the self-serve products. If LinkedIn grants it, add it to `LINKEDIN_SCOPES`, set `LINKEDIN_ENABLE_POST_ANALYTICS=true` and reconnect.
- **Mentions** need entity URNs. Organization IDs are visible to Page admins and through the Organization APIs, which require additional access. Person URNs generally need restricted access. The account registry therefore asks you to supply and confirm each URN, and the app never infers one.

The app never uses Selenium, Playwright, browser extensions or automated login.

### 5. n8n automation

Import the workflows from `n8n/workflows/` and follow **[docs/N8N.md](docs/N8N.md)**, which covers running n8n for free, setting up the Header Auth credential and configuring each workflow. In brief:

| Workflow | When | Endpoint |
| --- | --- | --- |
| 01 Daily research collection | 06:00 | `collect` |
| 02 Topic ranking | 06:20 | `rank` |
| 03 Research & source verification | 06:35 | `research` ×2 |
| 04 Draft generation | 07:15 | `generate` |
| 05 Editorial quality evaluation | 07:45 | `evaluate` |
| 06 Draft delivery | 08:00 | `digest` → optional notification |
| 07 Approved post publication | every 15 min | `publish` |
| 08 Publication logging | 21:00 daily / Sun 20:00 | `analytics`, `digest`, `learn` |
| 00 All-in-one daily pipeline | 06:00 | 01→06 chained |

The daily pipeline **never publishes**. Workflow 07 only processes drafts that you approved and scheduled in the dashboard.

Test any stage by hand:

```bash
curl -X POST "$APP_URL/api/automation/collect" -H "x-automation-secret: $AUTOMATION_API_SECRET" -H 'content-type: application/json' -d '{}'
```

### 6. Deploy to Vercel

1. Push the repo to GitHub and import it in Vercel. The framework (Next.js) is detected automatically.
2. Add every environment variable to Production (and Preview if you use it). Set `APP_URL` to the deployment URL.
3. Add the production URLs to the Supabase redirect URLs and to the LinkedIn app's redirect URLs.
4. The research and generation endpoints declare `maxDuration = 300`. On the Hobby plan this needs **Fluid compute**, which is the default for new projects. If you hit timeouts, lower the `research` limit to 1 in n8n.
5. **Exact-time publishing (08:45 IST Mon–Fri):** Vercel Hobby cron (`"20 3 * * 1-5"` in `vercel.json`) guarantees only the hour window, so it acts as a backup safety net. For minute-exact publishing at **08:45 IST** (and daily 20:00 IST analytics sync), choose one of:
   - **Option A — Supabase `pg_cron` (2-minute one-time paste):** Open Supabase Dashboard → **SQL Editor**, paste [`supabase/sql/precise_publish_cron.sql`](supabase/sql/precise_publish_cron.sql) (replacing `<APP_URL>` and `<AUTOMATION_API_SECRET>`), and run it once. Vault keeps the secret encrypted; `claim_due_schedules` ensures duplicate triggers are harmless.
   - **Option B — External cron (e.g. cron-job.org):** Create a `GET` job for `https://<your-app>/api/cron/publish` with header `Authorization: Bearer <AUTOMATION_API_SECRET>`, schedule `08:45` Mon–Fri in timezone `Asia/Kolkata`.
   - Optional env vars: `PUBLISH_MINUTE=45` (default `45` so `default_publish_hour = 8` schedules at `08:45` IST) and `LINKEDIN_FIRST_COMMENT=on` (defaults to **off**; set to `on` only if you want the app to post a verified insight + source link as the author's first comment right after publish).

No paid infrastructure is required: Supabase free tier, Vercel Hobby, self-hosted n8n, and you pay only for LLM usage.

---

## Daily workflow

1. **Morning (automated):** collect → rank → research → draft → QA. You might get zero, one or two drafts.
2. **Review:** open **Editorial**. Each draft comes with:
   - the research dossier (sources, verified evidence, limitations, counterarguments, claims needing care, and why this topic was chosen)
   - a claim-by-claim fact-check and a quality breakdown
   - hashtags and mentions, each with the reason it was suggested
3. **Edit** in the plain-text editor and preview, then **Re-run QA** if you made substantive changes.
4. **Approve.** This binds approval to the exact text plus the hashtags.
5. **Schedule.** The post publishes via the API; or, in pending mode, you copy it, post it yourself and mark it published.
6. **Learn:** your edits are diffed against the generated draft. Rules learned from them and phrase suggestions appear under **Writing Profile → Learning**, where you can accept or disable each one.

Use **Research Feed → Generate post** to draft any topic yourself, even one below the threshold. QA still applies. Add **topic notes** to give the writer personal context (for example, "I built a prototype of this"). Without that context, drafts never claim personal experience.

## Safety and quality guarantees

| Guarantee | How |
| --- | --- |
| No fabricated citations or URLs | URLs are taken only from HTTP responses. The writer cannot emit links; the system appends dossier URLs. QA blocks any URL that is not a dossier source. |
| No fabricated findings | Every finding must include a quote, and the quote must appear in the retrieved source text (`verifyQuote`). Findings that fail are marked unverified and must not be used. |
| No fabricated experience | The writer prompt forbids it. A deterministic first-person-claim detector blocks it when you have supplied no personal context. The LLM evaluator checks again against your context. |
| Engagement can't override accuracy | Topic gates (research quality, verified evidence, primary source retrieved) and QA gates (unsupported claims, factual support) are evaluated separately from the weighted score. |
| Zero-post days are normal | Drafting happens only for topics that are eligible, above the threshold and within your daily and backlog limits. |
| Human approval is mandatory | It is enforced by a DB check constraint. Publishing requires `approved_at`, the approved content hash must match the text being published, and any edit or hashtag change invalidates approval. |
| No duplicate posts | Exact content-hash uniqueness, a similarity check against published posts, one live schedule per draft, idempotency keys, and atomic claiming (`FOR UPDATE SKIP LOCKED`). |
| No blind retries | 429 and connection-refused errors are retried with backoff (at most 3 attempts). 5xx errors and timeouts mean the post may exist, so the schedule moves to **needs attention** and you check LinkedIn before retrying. |
| Secrets stay server-side | Service-role key, LLM key and LinkedIn tokens are never sent to the client. Tokens are encrypted at rest, and the token table has no RLS policies. |

## Extending

**Add a source** (no code): **Sources → Add a source**. Choose RSS, arXiv, GitHub releases or Hacker News, enter the configuration, and it is fetched once to verify it works.

**Add a source type** (one file): implement `SourceConnector` in `src/server/services/research/connectors/<name>.ts` with a `zod` config schema and a `fetch()` that returns only what the source provides. Then register it in `connectors/index.ts`. The dashboard form is generated from the connector's `fields`.

**ISRO:** at the time of writing, `isro.gov.in` exposes no working RSS feed. ISRO news reaches the system through NASA, ESA and SpaceNews, and through keyword matching on the Space pillar. If you find a reliable feed, add it as an RSS source.

## Testing

```bash
npm test                     # unit tests: scoring, dedup, evaluation, publishing, evidence, parsing, crypto…
LIVE=1 npx vitest run tests/live   # optional: hits real public sources (no credentials)
npm run typecheck && npm run lint && npm run build
```

The publishing tests run the real publisher against an in-memory repository and a scripted LinkedIn gateway. No production code path fakes a successful API response.

## Known limitations and pending items

- **LinkedIn API access depends on LinkedIn.** Posting needs the self-serve *Share on LinkedIn* product. Analytics and refresh tokens need approvals that LinkedIn may not grant to individual developers. Until then, analytics are entered manually and you reconnect every 60 days.
- **Mentions** become real tags only for accounts whose URN you have verified.
- **Pages that render with JavaScript** may yield little text. Such sources fail the "primary source retrieved" gate rather than being guessed at; for arXiv, full text comes from `arxiv.org/html/<id>` when available.
- **Paywalled sources** (some Nature articles) usually provide only an abstract, so the research-quality score reflects that.
- Images and documents in posts are not supported yet; posts are text only.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Redirected to `/login?error=not_allowed` | Add your email to `ALLOWED_EMAILS`. |
| "User preferences missing" from automation | `OWNER_USER_ID` must be your Supabase user UID. Automation bootstraps the profile automatically. |
| Banner: LLM not configured | Set `LLM_PROVIDER`, `LLM_API_KEY` and `LLM_MODEL`, then redeploy. |
| Source shows "Last fetch failed" | Open the URL; feeds move. Disable the source or update its URL on the Sources page. |
| Draft "Held back by QA" | Read the gate failures and claim checks. Edit, regenerate with an instruction, or reject. |
| Schedule "needs attention" | Check your LinkedIn profile. If the post exists, choose *Mark as published* and paste its URL; otherwise choose *Retry*. |
| LinkedIn `403 ACCESS_DENIED` | The app lacks `w_member_social` (add *Share on LinkedIn* and reconnect). |
| n8n 401 / 503 | Wrong `x-automation-secret` / missing env; check `GET /api/health`. |
