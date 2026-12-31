<div align="center">

# LinkAdin

**An autonomous technical research, quote-verification, visual generation, and LinkedIn publishing engine.**  
*Built for engineers who want consistent, grounded technical writing on LinkedIn — without AI slop, fabricated stats, or browser scraping.*

[![Live Showcase](https://img.shields.io/badge/Live_Showcase-link--adin.vercel.app-2b4c7e?style=for-the-badge)](https://link-adin.vercel.app/showcase)
[![Follow on LinkedIn](https://img.shields.io/badge/Follow_on_LinkedIn-Adityavardhan_Jain-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/adityavardhan-jain/)
[![GitHub Stars](https://img.shields.io/github/stars/Adityavardhanjain/LinkAdin?style=for-the-badge&color=1c1b19)](https://github.com/Adityavardhanjain/LinkAdin/stargazers)

![Next.js 16](https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres_%2B_pg__cron-3FCF8E?style=flat-square&logo=supabase&logoColor=white)
![LinkedIn REST API](https://img.shields.io/badge/LinkedIn-Official_REST_API-0A66C2?style=flat-square&logo=linkedin)
![Vitest](https://img.shields.io/badge/Tests-125%2B_Unit_Tests-6E9F18?style=flat-square&logo=vitest&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-57534e?style=flat-square)

**[Live Showcase & Generated Posts →](https://link-adin.vercel.app/showcase)** · **[Architecture](docs/ARCHITECTURE.md)** · **[Quickstart](#quickstart)** · **[Follow Live Posts on LinkedIn →](https://www.linkedin.com/in/adityavardhan-jain/)**

</div>

---

## See It Running Live

Want to see what the pipeline actually produces in production?

- **Browse the public showcase:** [**link-adin.vercel.app/showcase**](https://link-adin.vercel.app/showcase) — live published posts, pipeline telemetry, architecture, and Wednesday PDF carousels (strictly read-only, zero private data exposed).
- **Follow the live feed on LinkedIn:** [**Adityavardhan Jain**](https://www.linkedin.com/in/adityavardhan-jain/) — publishes autonomously every **Tuesday, Wednesday (PDF Carousel), and Thursday at 10:00 AM IST**, covering AI systems, distributed infrastructure, open-source releases, and frontier research.

> If you find the architecture useful, **drop a star** on this repo — it helps other engineers discover it and keeps the project growing.

### Auto-Generated Wednesday PDF Carousel Preview

Every Wednesday, LinkAdin automatically extracts verified dossier findings, renders 1080×1350 editorial slides with `next/og`, assembles a PDF with `pdf-lib`, and publishes it through LinkedIn's Documents API:

<table>
  <tr>
    <td width="33%"><img src="docs/assets/carousel-cover.png" alt="Generated carousel cover slide" /></td>
    <td width="33%"><img src="docs/assets/carousel-stat.png" alt="Generated carousel stat slide" /></td>
    <td width="33%"><img src="docs/assets/carousel-closing.png" alt="Generated carousel closing slide" /></td>
  </tr>
</table>

---

## Why LinkAdin?

Most "AI LinkedIn automation" tools fail engineers in three predictable ways:
1. **Hallucinated authority** — they invent benchmarks, fake personal stories ("Last week I rebuilt..."), and repeat the same viral-template clichés.
2. **Brittle, ban-prone scraping** — they automate browser sessions or hijack cookies, putting accounts at risk.
3. **Zero feedback loop** — they blast generic text with no media, no structural variety, and no learning from what actually resonates.

**LinkAdin treats personal technical publishing like a real software pipeline:**
- Every factual claim is grounded in **verbatim quotes verified against retrieved primary sources** (`verifyQuote`).
- Prose drafting is **separated from metadata/visual JSON** and checked by deterministic rules, a **structural sameness detector**, and an **independent evaluator model**.
- Visuals are generated per post — primary hero imagery, **1080×1350 editorial infographics (`next/og`)**, and **multi-slide Wednesday PDF carousels (`pdf-lib`)** uploaded via LinkedIn's official Documents API.
- Publishing uses **only LinkedIn's official REST APIs** (`POST /rest/posts`, Images API, Documents API) with **SHA-256 content-hash binding** and **AES-256-GCM encrypted tokens**.
- Runs on **$0 infrastructure** (Supabase free tier + Vercel Hobby + self-hosted n8n — pay only for LLM tokens).

---

## Architecture

```mermaid
flowchart LR
  S["Primary Sources<br/>RSS · arXiv · GitHub · HN"] --> C["1 · Collect & Dedup"]
  C --> R["2 · Multi-Signal Rank<br/>heuristics + LLM"]
  R --> D["3 · Verify Dossier<br/>verbatim quote check"]
  D --> W["4 · Two-Stage Write & QA<br/>rules · sameness · fact-check"]
  W --> M["5 · Visual & Carousel Engine<br/>1080×1350 Satori · Wed PDF"]
  M --> P["6 · Publish (Tue/Wed/Thu 10:00 IST)<br/>SHA-256 hash · LinkedIn REST API"]
  P --> A["7 · Daily Metrics Sync<br/>public JSON-LD · XLSX · API"]
  A --> L["8 · Weekly Prompt Learning<br/>all-time performance + edits"]
  L -. evolves voice & rules .-> W
```

See **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** for the full scoring formula, mandatory gates, verification model, and publishing state machine.

---

## Key Capabilities

| Layer | What LinkAdin Does |
| --- | --- |
| **Multi-Source Research Engine** | Modular connectors for RSS/Atom, arXiv API, GitHub Releases, and Hacker News (Algolia). Ships with 29 curated technical sources (AI labs, engineering blogs, papers, space/systems feeds). Add new sources from the UI without touching code. |
| **Semantic & URL Deduplication** | Canonicalizes URLs (normalizing tracking params and arXiv variants), checks title similarity and body shingles against past topics and published posts. |
| **Quote-Verified Research Dossiers** | Retrieves primary source text + linked papers/repos. Every finding must include a verbatim quote verified deterministically against the fetched document. |
| **Two-Stage Writer + Independent QA** | Stage 1 writes clean spoken-English prose; Stage 2 extracts claims, hashtags, mentions, and visual specs. Deterministic rules block unknown URLs, fabricated experience, secrets/PII, and structural sameness against recent posts before an independent LLM fact-checks claims. |
| **Visual & Wednesday Carousel Engine** | Automatically pairs posts with source/editorial photography, renders **1080×1350 portrait infographic cards** (`next/og`), and builds **6–8 slide Wednesday PDF carousels** (`pdf-lib`) published via LinkedIn's Documents API with automatic fallback. |
| **Autopilot or Human-in-the-Loop** | Toggle between manual editorial review and full autopilot (`require_human_approval = false`). Hard factual, safety, and duplicate gates stay enforced in both modes. |
| **Exact-Minute Scheduling** | Supabase `pg_cron` + `pg_net` triggers exact-minute publishing on **Tue/Wed/Thu at 10:00 AM IST**, daily metrics sync at **20:00 IST**, and weekly learning on **Sundays at 20:30 IST**. |
| **Automated Metrics & Weekly Learning** | Syncs public reactions/comments daily via unauthenticated Schema.org JSON-LD, supports LinkedIn Creator `.xlsx` exports and `r_member_postAnalytics`, and evolves writing rules weekly from all-time performance + your manual edits. |
| **Comment Assistant (`/engage`)** | Drafts grounded, human-editable comments from recent research dossiers and posts only on your explicit click (zero auto-commenting, zero scraping). |
| **Public Portfolio Showcase (`/showcase`)** | Built-in read-only public showcase page displaying your architecture, live counters, and published posts with zero confidential data exposed. |

---

## Engineering & Safety Guarantees

| Guarantee | Enforcement Mechanism |
| --- | --- |
| **No fabricated citations or stats** | `verifyQuote` checks every dossier finding verbatim against fetched source text; carousel slide numbers are cross-checked against verified findings. |
| **No invented personal experience** | Deterministic first-person claim detector + LLM evaluator block claims of building/deploying anything absent from your profile or topic notes (while permitting clear first-person opinions). |
| **Cryptographic publish integrity** | Approval binds a SHA-256 hash of exact post body + deterministically ordered hashtags. Any drift halts publication. |
| **No duplicate or double-posted items** | Content-hash uniqueness, 80% similarity guard, atomic `FOR UPDATE SKIP LOCKED` schedule claiming, and zero blind retries on ambiguous 5xx/timeout outcomes. |
| **Official APIs & encrypted secrets** | Uses LinkedIn OAuth 2.0 + official REST APIs exclusively (zero Selenium/Playwright/cookies). Tokens are encrypted at rest with AES-256-GCM in a service-role-only table with zero client RLS policies. |

---

## Project Structure

```text
src/
  app/
    (dashboard)/            Overview, Research, Editorial, Engage, Calendar, Analytics, Profile, Sources, Accounts, Settings
    showcase/               Public read-only portfolio showcase (/showcase)
    actions/                Server Actions wrapping pipeline stages
    api/automation/[task]   Authenticated automation endpoints (collect | rank | research | generate | evaluate | digest | publish | analytics | learn)
    api/cron/publish        Cron trigger for scheduled publishing + non-blocking analytics sync
    api/linkedin/           OAuth 2.0 connect + callback
    api/health              Secret-free configuration & health probe
  server/
    services/               Pure, unit-tested domain services (research, dedup, scoring, writing, verification, publishing, carousel, public-metrics, showcase)
    pipeline/               DB-backed orchestration for each stage
    llm/                    Provider-agnostic LLM client (OpenAI, Anthropic, Gemini, any OpenAI-compatible API)
  lib/                      Env validation, Supabase clients, AES-256-GCM crypto, XLSX parser, dates, types
supabase/
  migrations/               Postgres schema, indexes, RLS policies, atomic claim RPC
  sql/                      Exact-minute pg_cron + pg_net schedule template
n8n/workflows/              9 importable n8n workflows
tests/                      125+ Vitest unit tests (+ optional live source checks)
```

---

## Quickstart

Prerequisites: **Node.js ≥ 20.9**, a free [Supabase](https://supabase.com) project, an LLM API key (Gemini, OpenAI, Anthropic, or OpenRouter/Groq/Ollama), and optionally a LinkedIn Developer App + n8n.

```bash
git clone https://github.com/Adityavardhanjain/LinkAdin.git
cd LinkAdin
npm install
cp .env.example .env.local   # fill in Supabase + LLM credentials
npm run dev                  # http://localhost:3000 (showcase at /showcase)
```

<details>
<summary><strong>1. Supabase setup & security model</strong></summary>

1. Create a free project at [supabase.com](https://supabase.com).
2. Run the migrations in order via **SQL Editor** (or `supabase db push`):
   - `supabase/migrations/20261128000001_core_schema.sql`
   - `supabase/migrations/20261128000002_rls.sql`
3. Under **Authentication → Providers / URL Configuration**:
   - Keep **Email** enabled and **disable "Allow new users to sign up"** (single-user app).
   - Add `http://localhost:3000/auth/callback` and `https://<your-app>/auth/callback` to **Redirect URLs**.
4. Create your user under **Authentication → Users → Add user**, copy the **UID** into `OWNER_USER_ID`, and add your email to `ALLOWED_EMAILS`.
5. Copy **Project URL**, **anon key**, and **service_role key** into `.env.local` (never prefix `SUPABASE_SERVICE_ROLE_KEY` with `NEXT_PUBLIC_`).

**RLS model:** Every table enforces `user_id = auth.uid()` with zero `anon` access. `linkedin_connections` has **no RLS policies at all** (service-role only). `published_posts` and `publish_attempts` are read-only from the browser.

</details>

<details>
<summary><strong>2. Environment variables & LLM providers</strong></summary>

See [`.env.example`](.env.example) for the complete annotated list. Core variables:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser/session client |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only automation, token vault & `/showcase` public loader |
| `OWNER_USER_ID`, `ALLOWED_EMAILS` | Single-user ownership and fail-closed sign-in allowlist |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32` — AES-256-GCM key for LinkedIn OAuth tokens |
| `AUTOMATION_API_SECRET` | `openssl rand -hex 32` — constant-time `x-automation-secret` auth |
| `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` | `gemini`, `openai`, `anthropic`, or `openai_compatible` |
| `LLM_MODEL_WRITER`, `LLM_MODEL_EVALUATOR` | **Recommended:** use a stronger writing model and a distinct evaluator model for independent QA |
| `LINKEDIN_*` | Optional — app runs in manual draft/export mode until configured |
| `PUBLISH_MINUTE`, `LINKEDIN_FIRST_COMMENT` | Optional — `PUBLISH_MINUTE` defaults to `0` (`10:00 IST` with hour `10`); `LINKEDIN_FIRST_COMMENT` defaults to **off** (set `on` to enable own-post first comment) |

Check configuration anytime at `GET /api/health` (returns booleans & warnings only, never secret values).

</details>

<details>
<summary><strong>3. LinkedIn OAuth setup (official APIs only)</strong></summary>

1. Create an app at [linkedin.com/developers/apps](https://www.linkedin.com/developers/apps) linked to a LinkedIn Page.
2. Under **Products**, enable:
   - **Sign In with LinkedIn using OpenID Connect** (`openid`, `profile`)
   - **Share on LinkedIn** (`w_member_social`)
3. Add authorized redirect URL: `https://<your-app>/api/linkedin/callback` (and `http://localhost:3000/api/linkedin/callback` locally).
4. Set `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_REDIRECT_URI`, `LINKEDIN_SCOPES="openid profile w_member_social"`, and `LINKEDIN_API_VERSION=202611`.
5. Open **Settings → Connect LinkedIn** in the dashboard.

*Notes:* Member tokens last 60 days (the dashboard warns before expiry). Full impression analytics via `GET /rest/memberCreatorPostAnalytics` require LinkedIn's approval-gated `r_member_postAnalytics` scope; out of the box, LinkAdin automatically syncs public reactions/comments via Schema.org JSON-LD and supports native LinkedIn `.xlsx` Top Posts uploads on `/analytics`.

</details>

<details>
<summary><strong>4. Exact-time scheduling, n8n & Vercel deployment</strong></summary>

1. Push to GitHub and import into Vercel (Next.js 16 is detected automatically). Set `APP_URL` and all production env vars.
2. **Exact-time publishing & learning (`pg_cron`):** Paste [`supabase/sql/precise_publish_cron.sql`](supabase/sql/precise_publish_cron.sql) (filling in `<APP_URL>` and `<AUTOMATION_API_SECRET>`) into Supabase **SQL Editor** and run once. This schedules:
   - **Tue/Wed/Thu `10:00 AM IST` (`30 4 * * 2-4` UTC):** Publish scheduled post (with Wednesday PDF carousel)
   - **Daily `20:00 IST` (`30 14 * * *` UTC):** Automated public metrics sync
   - **Sundays `20:30 IST` (`0 15 * * 0` UTC):** Weekly all-time analysis & prompt learning
3. **Backup cron:** `vercel.json` runs a backup publish check at `35 4 * * 2-4` UTC (`10:05 IST` Tue–Thu); `claim_due_schedules` makes duplicate triggers idempotent.
4. **Daily research & drafting (n8n):** Import workflows from `n8n/workflows/` and follow [docs/N8N.md](docs/N8N.md) to run `collect → rank → research → generate → evaluate` each morning.

</details>

<details>
<summary><strong>5. Testing & troubleshooting</strong></summary>

```bash
npm test                                  # 125+ unit tests (scoring, dedup, QA, carousel PDF, XLSX, publishing, showcase)
LIVE=1 npx vitest run tests/live          # optional: verifies live public connectors (no credentials required)
npm run typecheck && npm run lint && npm run build
```

| Symptom | Fix |
| --- | --- |
| Redirected to `/login?error=not_allowed` | Add your email to `ALLOWED_EMAILS`. |
| "User preferences missing" from automation | Set `OWNER_USER_ID` to your Supabase user UID. |
| LinkedIn `403 ACCESS_DENIED` | Enable *Share on LinkedIn* (`w_member_social`) and reconnect in Settings. |
| Schedule moved to `needs_attention` | Check LinkedIn before retrying — LinkAdin never blindly retries ambiguous 5xx/timeouts. |
| n8n `401` / `503` | Verify `x-automation-secret` and check `GET /api/health`. |

</details>

---

## Follow & Contribute

- **Follow the live output & engineering breakdowns on LinkedIn:** [**linkedin.com/in/adityavardhan-jain**](https://www.linkedin.com/in/adityavardhan-jain/)
- **Explore the live public showcase:** [**link-adin.vercel.app/showcase**](https://link-adin.vercel.app/showcase)
- **Found this helpful?** Star the repository, fork it to run your own grounded editorial desk, or open an issue/PR with new source connectors!
