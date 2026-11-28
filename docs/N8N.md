# n8n automation

The app does all the real work; n8n is only a **scheduler** that calls the app's automation API on a timetable. Every workflow lives in [`n8n/workflows/`](../n8n/workflows) as an importable JSON file.

## 1. Run n8n for free

**Option A — self-hosted with Docker (free forever):**

```bash
docker run -it --rm --name n8n -p 5678:5678 -v n8n_data:/home/node/.n8n docker.n8n.io/n8nio/n8n
```

Open http://localhost:5678 and create the owner account. The `n8n_data` volume keeps your workflows and credentials between restarts. Schedules only fire while the container is running — for 24/7 operation run it on an always-on machine/VPS (add `-d --restart unless-stopped` instead of `-it --rm`).

> If the app runs on your host at `http://localhost:3000`, use `http://host.docker.internal:3000` as `appUrl` from inside the container (on Linux add `--add-host=host.docker.internal:host-gateway`).

**Option B — n8n Cloud:** start a free trial at https://n8n.io and import the same files.

The workflows intentionally avoid `$vars` / `$env` (paid or locked features); the app URL lives in a plain **Config** node in each workflow.

## 2. Set up

1. **Create the credential** — *Credentials → Add credential → Header Auth*:
   - Credential name: `LinkedIn Agent – Automation Secret`
   - Name: `x-automation-secret`
   - Value: the `AUTOMATION_API_SECRET` from the app's environment (`.env.local` / Vercel env vars)
2. **Import workflows** — *Workflows → Import from file* (or *⋯ → Import from File* inside an empty workflow) and select each JSON from `n8n/workflows/`.
3. **Fix up each imported workflow:**
   - Open the **Config** node and set `appUrl` to your deployment, e.g. `https://your-app.vercel.app` (no trailing slash).
   - Open each **HTTP Request** node and select the `LinkedIn Agent – Automation Secret` credential (imported files reference a placeholder id `REPLACE_ME`).
   - *Workflow settings → Timezone*: the files ship with `Asia/Kolkata`; change it to yours so cron times mean what you expect.
   - Optional: enable the **notification** nodes (see §5).
4. **Test** each workflow with *Execute workflow*, then toggle it **Active**.

Choose **either** the all-in-one workflow `00` **or** the staged workflows `01`–`06`. Workflows `07` and `08` are needed in both setups.

## 3. Workflows

| File | Schedule (workflow tz) | Endpoint(s) | What it does |
|---|---|---|---|
| `00-daily-editorial-pipeline-all-in-one.json` | Daily 06:00 | collect → rank → research ×2 → generate → evaluate → digest | Alternative to 01–06 in one workflow; each stage continues on error. Never publishes. |
| `01-daily-research-collection.json` | Daily 06:00 (`0 6 * * *`) | `collect` `{}` | Pulls fresh items from research sources. |
| `02-topic-ranking.json` | Daily 06:20 (`20 6 * * *`) | `rank` `{"limit":80,"assessTop":10}` | Scores new topics, deep-assesses the top 10. |
| `03-research-and-source-verification.json` | Daily 06:35 (`35 6 * * *`) | `research` `{"limit":2}` ×2 (sequential) | Builds dossiers and verifies sources, in two small batches to avoid timeouts. |
| `04-draft-generation.json` | Daily 07:15 (`15 7 * * *`) | `generate` `{}` | Drafts eligible topics. Zero drafts is a valid outcome. |
| `05-editorial-quality-evaluation.json` | Daily 07:45 (`45 7 * * *`) | `evaluate` `{}` | Editorial QA + quality score for unevaluated drafts. |
| `06-draft-delivery.json` | Daily 08:00 (`0 8 * * *`) | `digest` `{}` | If `shouldNotify`, sends a summary (email node, disabled by default). Drafts are already in the dashboard. |
| `07-approved-post-publication.json` | Every 15 min (`*/15 * * * *`) | `publish` `{}` | Publishes only human-approved drafts whose scheduled time has arrived. No HTTP retry. |
| `08-publication-logging.json` | Daily 21:00 (`0 21 * * *`) and Sunday 20:00 (`0 20 * * 0`) | `analytics`, `digest`, `learn` | 21:00: sync post analytics → notify on errors; digest → notify if `needsAttention > 0`. Sunday: learn style rules from your edits. |

All endpoints are `POST {appUrl}/api/automation/{task}` with header `x-automation-secret` and a JSON body. Responses: `{ "ok": true, "task", "result" }` or `{ "ok": false, "error" }` with a 4xx/5xx status. Most results look like `{ runId, status: "succeeded" | "partial" | "failed", stats, errors }`; `digest` returns `{ shouldNotify, pendingDrafts[], needsAttention, discoveredToday, text }`.

## 4. Safety guarantees

- **The daily pipeline never publishes.** `collect`, `rank`, `research`, `generate`, `evaluate`, `digest`, `analytics` and `learn` cannot post to LinkedIn.
- **`publish` only processes human-approved, scheduled drafts** whose time has arrived. It never approves anything; approval is always a manual action in the dashboard.
- **Duplicate prevention and ambiguous-failure handling live in the app**, not in n8n: due schedules are claimed atomically (`FOR UPDATE SKIP LOCKED`), so overlapping runs cannot double-post; interrupted or ambiguous publishes go to **needs attention** rather than being retried. That's why the publish node has `retryOnFail: false` — the next 15-minute run handles anything legitimately due.
- The automation secret is only ever sent as a header from an n8n credential; it is not stored in workflow JSON.

## 5. Notifications (optional)

Workflows `00`, `06` and `08` contain **Send Email** nodes that are **disabled** and use placeholder addresses. To enable: create an SMTP credential, set from/to, and right-click the node → *Activate*. To use **Telegram** or **Slack** instead, replace the node with *Telegram → Send Message* / *Slack → Send Message* and use `{{ $json.result.text }}` as the message (it already includes links to each draft).

## 6. Manual test with curl

```bash
APP_URL=https://your-app.vercel.app
SECRET=your-automation-secret
curl -X POST "$APP_URL/api/automation/collect" -H "x-automation-secret: $SECRET" -H 'content-type: application/json' -d '{}'
# other tasks: rank, research, generate, evaluate, digest, publish, analytics, learn
curl -X POST "$APP_URL/api/automation/research" -H "x-automation-secret: $SECRET" -H 'content-type: application/json' -d '{"limit":1}'
```

`GET $APP_URL/api/automation/<task>` lists the available tasks without running anything.

## 7. Vercel timeouts

- The automation route sets `maxDuration = 300`. On the Hobby plan, 300s requires **Fluid compute** to be enabled for the project (otherwise functions are cut off much earlier).
- n8n HTTP nodes use a 300 000 ms timeout to match.
- `research` is the slowest task. If you hit timeouts (504 / `FUNCTION_INVOCATION_TIMEOUT`), reduce its `limit` to `1` (and add more sequential batches if you want more dossiers per day).
- In workflow `00`, each stage is a separate HTTP request, so the 300s limit applies per stage, not to the whole pipeline.

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `401` | Wrong or missing secret. Check the Header Auth credential: name must be exactly `x-automation-secret`, value must match `AUTOMATION_API_SECRET`. |
| `503` | Server environment not configured (missing Supabase / owner / LLM / LinkedIn env vars, or `AUTOMATION_API_SECRET` unset). Check `GET {appUrl}/api/health` — it reports which pieces are configured (booleans only). |
| `404 Unknown task` | Typo in the URL path; the response lists valid tasks. |
| `400 Invalid body` | Body must be JSON matching `{ sourceIds?, limit?, assessTop?, draftIds? }`. |
| `500` / `status: "partial"` | A stage hit an error; see the `errors` array in the response and the run log in the dashboard. |
| Timeout / 504 | See §7 — lower `research.limit`, enable Fluid compute. |
| Workflow fires at the wrong hour | Set the workflow timezone (Workflow settings) and/or `GENERIC_TIMEZONE` for self-hosted n8n. |
| `analytics` returns `stats.skipped: true` | Expected unless LinkedIn post analytics are enabled and the token has `r_member_postAnalytics`. |
| Credential "not found" after import | Re-select the Header Auth credential on every HTTP node (the files use a `REPLACE_ME` placeholder id). |
