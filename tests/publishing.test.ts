import { describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { contentHash } from "@/lib/crypto";
import { extractPostMetricRows } from "@/lib/metrics-import";
import { readXlsxSheets } from "@/lib/xlsx-lite";
import { composeFinalPost, escapeLittleText, toLittleText } from "@/server/services/publishing/compose";
import { computeVisitorHash, isBotUserAgent, recordClickInStats, rewriteLinksForTracking } from "@/server/services/publishing/click-tracker";
import { buildAuthorizationUrl, buildPostPayload, buildResharePayload, createPost, getPostMetric, parseLinkedInPostUrn, resharePost, type FetchLike } from "@/server/services/publishing/linkedin-client";
import { sanitizeRepostCommentary, selectNextRepostCandidate, type RepostCandidate } from "@/server/services/publishing/repost";
import { sanitizeShowcasePosts } from "@/server/services/showcase";
import { nextWednesdaySlot, pickSpotlightModulePath, selectNextProjectRepo } from "@/server/services/research/github-projects";
import { checkPublishable, MAX_ATTEMPTS, publishSchedule, type LinkedInGateway, type PublishableDraft, type PublishRepo } from "@/server/services/publishing/publisher";
import { filterVerifiedCarouselSlides, renderCarouselPdf, type CarouselSpec } from "@/server/services/publishing/carousel";
import { renderEditorialCardPng } from "@/server/services/publishing/card-image";
import { nextOptimalSlot } from "@/server/services/publishing/schedule-slot";
import { parseLinkedInPublicJsonLd } from "@/server/services/publishing/public-metrics";
import { env } from "@/lib/env";
import { utcToLocalInput } from "@/lib/dates";

describe("little text format", () => {
  it("escapes every reserved character", () => {
    expect(escapeLittleText("a|b{c}d@e[f]g(h)i<j>k#l\\m*n_o~p")).toBe("a\\|b\\{c\\}d\\@e\\[f\\]g\\(h\\)i\\<j\\>k\\#l\\\\m\\*n\\_o\\~p");
  });

  it("turns hashtags into HashtagTemplates and escapes the rest", () => {
    const { commentary } = toLittleText("Results (preliminary) are in.\n\n#MachineLearning #LLM", []);
    expect(commentary).toBe("Results \\(preliminary\\) are in.\n\n{hashtag|\\#|MachineLearning} {hashtag|\\#|LLM}");
  });

  it("creates a mention only for valid URNs, at the first whole-word occurrence, never inside URLs", () => {
    const text = "ESA and NASA collaborated. NASA said more later.\nSource: https://nasa.gov/x";
    const { commentary, linkedMentions, unplacedMentions } = toLittleText(text, [
      { name: "NASA", urn: "urn:li:organization:1234" },
      { name: "ESA", urn: "not-a-urn" },
    ]);
    expect(commentary).toContain("@[NASA](urn:li:organization:1234) said more later".replace(" said more later", "") );
    expect(commentary.match(/@\[NASA\]/g)?.length).toBe(1);
    expect(commentary.startsWith("ESA and @[NASA](urn:li:organization:1234) collaborated.")).toBe(true);
    expect(linkedMentions).toEqual(["NASA"]);
    expect(unplacedMentions).toEqual(["ESA"]);
    expect(commentary).toContain("https://nasa.gov/x");
  });

  it("never emits a plain-text @mention", () => {
    const { commentary } = toLittleText("Thanks @someone for the pointer", []);
    expect(commentary).toContain("\\@someone");
  });

  it("composeFinalPost appends unique hashtags once", () => {
    expect(composeFinalPost("Body text", ["#LLM", "LLM", "Data Engineering", "Databases"])).toBe("Body text\n\n#LLM #Databases");
    expect(composeFinalPost("Body with #LLM inline", ["LLM"])).toBe("Body with #LLM inline");
    expect(composeFinalPost("  Body  ", [])).toBe("Body");
  });
});

describe("LinkedIn client", () => {
  it("builds the OAuth authorization URL with state and scopes", () => {
    const url = new URL(buildAuthorizationUrl({ clientId: "abc", redirectUri: "https://app.example/api/linkedin/callback", scopes: ["openid", "profile", "w_member_social"] }, "st4te"));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("st4te");
    expect(url.searchParams.get("scope")).toBe("openid profile w_member_social");
  });

  it("builds the documented Posts API payload (text-only and with image media)", () => {
    expect(buildPostPayload("urn:li:person:abc", "Hello")).toEqual({
      author: "urn:li:person:abc",
      commentary: "Hello",
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    });
    expect(buildPostPayload("urn:li:person:abc", "Hello", { id: "urn:li:image:123", altText: "Diagram" })).toMatchObject({
      content: { media: { id: "urn:li:image:123", altText: "Diagram" } },
    });
    expect(buildPostPayload("urn:li:person:abc", "Carousel", { id: "urn:li:document:doc1", title: "My Slide Deck" })).toMatchObject({
      content: { media: { id: "urn:li:document:doc1", title: "My Slide Deck" } },
    });
    expect(parseLinkedInPostUrn("https://www.linkedin.com/posts/ada_topic-activity-7538820324109291521-abcd")).toBe("urn:li:activity:7538820324109291521");
    expect(parseLinkedInPostUrn("https://www.linkedin.com/feed/update/urn:li:ugcPost:7538457916543107072/")).toBe("urn:li:ugcPost:7538457916543107072");
  });

  const call = (fetchImpl: FetchLike) => createPost({ accessToken: "t", apiVersion: "202611", authorUrn: "urn:li:person:x", commentary: "c" }, fetchImpl);

  it("sends the required versioning headers and reads the post id from x-restli-id", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:1" } }));
    const r = await call(fetchImpl);
    expect(r).toEqual({ kind: "success", postUrn: "urn:li:share:1", status: 201 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.linkedin.com/rest/posts");
    const h = init!.headers as Record<string, string>;
    expect(h["LinkedIn-Version"]).toBe("202611");
    expect(h["X-Restli-Protocol-Version"]).toBe("2.0.0");
    expect(h.authorization).toBe("Bearer t");
  });

  it("classifies responses so ambiguous outcomes are never retried blindly", async () => {
    const resp = (status: number, headers: Record<string, string> = {}) => async () => new Response("err", { status, headers });
    expect((await call(resp(429, { "retry-after": "120" }))).kind).toBe("retryable");
    expect(await call(resp(429, { "retry-after": "120" }))).toMatchObject({ retryAfterSec: 120 });
    expect((await call(resp(401))).kind).toBe("permanent");
    expect((await call(resp(403))).kind).toBe("permanent");
    expect((await call(resp(422))).kind).toBe("permanent");
    expect((await call(resp(500))).kind).toBe("ambiguous");
    expect((await call(resp(503))).kind).toBe("ambiguous");
    expect((await call(async () => new Response(null, { status: 201 }))).kind).toBe("ambiguous"); // 201 without id
    expect((await call(async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); })).kind).toBe("ambiguous");
    expect((await call(async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); })).kind).toBe("retryable");
  });

  it("queries member post analytics with the documented entity finder", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => Response.json({ elements: [{ count: 42 }] }));
    const v = await getPostMetric({ accessToken: "t", apiVersion: "202611", postUrn: "urn:li:share:7", metric: "IMPRESSION" }, fetchImpl);
    expect(v).toBe(42);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://api.linkedin.com/rest/memberCreatorPostAnalytics?q=entity&entity=(share:urn%3Ali%3Ashare%3A7)&queryType=IMPRESSION&aggregation=TOTAL");
  });
});

// ---------------------------------------------------------------------------
// Publisher safety rules (in-memory repo + scripted gateway)
// ---------------------------------------------------------------------------

function approvedDraft(overrides: Partial<PublishableDraft> = {}): PublishableDraft {
  const content =
    overrides.content ??
    "Raft is usually taught as the understandable consensus protocol, but the part that bites teams in production is not leader election. It is the interaction between log compaction, snapshot transfer and slow followers, which the original paper treats briefly and most implementations handle differently.\n\nThe new write-up is a thoughtful look at how those choices change tail latency under partial network partitions.\n\nSource: https://example.org/raft";
  const hashtags = overrides.hashtags ?? ["DistributedSystems"];
  return {
    id: "d1",
    status: "scheduled",
    approved_at: "2026-11-28T00:00:00Z",
    approved_content_hash: contentHash(composeFinalPost(content, hashtags)),
    content,
    topic_id: "t1",
    pillar_id: "p1",
    format: "technical_insight",
    hashtags,
    mentions: [],
    ...overrides,
  };
}

function memoryRepo(draft: PublishableDraft | null, published: { id: string; content: string; hash?: string }[] = []) {
  const state = {
    attempts: [] as Parameters<PublishRepo["recordAttempt"]>[0][],
    schedule: [] as { id: string; patch: Parameters<PublishRepo["updateSchedule"]>[1] }[],
    draftStatus: [] as string[],
    inserted: [] as Parameters<PublishRepo["insertPublished"]>[0][],
  };
  const repo: PublishRepo = {
    getDraft: async () => draft,
    findPublishedByHash: async (h) => (published.find((p) => p.hash === h) ? { id: "existing" } : null),
    recentPublished: async () => published,
    recordAttempt: async (a) => void state.attempts.push(a),
    updateSchedule: async (id, patch) => void state.schedule.push({ id, patch }),
    updateDraftStatus: async (_id, s) => void state.draftStatus.push(s),
    insertPublished: async (p) => void state.inserted.push(p),
  };
  return { repo, state };
}

function gateway(outcomes: Awaited<ReturnType<LinkedInGateway["createPost"]>>[], access: Awaited<ReturnType<LinkedInGateway["getAccess"]>> = { ok: true, accessToken: "tok", memberUrn: "urn:li:person:me" }) {
  const calls: string[] = [];
  const gw: LinkedInGateway = {
    getAccess: async () => access,
    createPost: async (_t, _a, commentary) => {
      calls.push(commentary);
      return outcomes.shift() ?? { kind: "permanent", status: 400, error: "no scripted outcome" };
    },
    postUrl: (urn) => `https://www.linkedin.com/feed/update/${urn}/`,
  };
  return { gw, calls };
}

const schedule = { id: "s1", draft_id: "d1", attempts: 1 };

describe("publisher", () => {
  it("refuses unapproved drafts without calling LinkedIn", async () => {
    for (const d of [approvedDraft({ status: "pending_review", approved_at: null, approved_content_hash: null }), approvedDraft({ status: "qa_failed" }), null]) {
      const { repo, state } = memoryRepo(d);
      const { gw, calls } = gateway([]);
      const r = await publishSchedule(schedule, { repo, linkedin: gw });
      expect(r.status).toBe("blocked");
      expect(calls).toHaveLength(0);
      expect(state.schedule.at(-1)?.patch.status).toBe("failed");
    }
  });

  it("refuses content that changed after approval", async () => {
    const d = approvedDraft();
    const changed = { ...d, content: d.content + " (edited later)" };
    const { repo } = memoryRepo(changed);
    const { gw, calls } = gateway([]);
    const r = await publishSchedule(schedule, { repo, linkedin: gw });
    expect(r).toMatchObject({ status: "blocked" });
    expect((r as { reason: string }).reason).toMatch(/changed after approval/);
    expect(calls).toHaveLength(0);
    // Toggling hashtags after approval is also a change
    expect(checkPublishable({ ...d, hashtags: [] }).ok).toBe(false);
  });

  it("prevents publishing identical or near-identical content twice", async () => {
    const d = approvedDraft();
    const finalText = composeFinalPost(d.content, d.hashtags);
    const exact = memoryRepo(d, [{ id: "p", content: finalText, hash: contentHash(finalText) }]);
    const g1 = gateway([]);
    expect((await publishSchedule(schedule, { repo: exact.repo, linkedin: g1.gw })).status).toBe("blocked");
    expect(g1.calls).toHaveLength(0);

    const near = memoryRepo(d, [{ id: "p", content: finalText.replace("thoughtful", "considered") }]);
    const g2 = gateway([]);
    expect((await publishSchedule(schedule, { repo: near.repo, linkedin: g2.gw })).status).toBe("blocked");
    expect(g2.calls).toHaveLength(0);
  });

  it("publishes an approved draft and logs it exactly once", async () => {
    const { repo, state } = memoryRepo(approvedDraft());
    const { gw, calls } = gateway([{ kind: "success", postUrn: "urn:li:share:99", status: 201 }]);
    const r = await publishSchedule(schedule, { repo, linkedin: gw });
    expect(r).toEqual({ status: "published", postUrn: "urn:li:share:99" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("{hashtag|\\#|DistributedSystems}");
    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toMatchObject({ postUrn: "urn:li:share:99", postUrl: "https://www.linkedin.com/feed/update/urn:li:share:99/" });
    expect(state.schedule.at(-1)?.patch.status).toBe("published");
    expect(state.draftStatus.at(-1)).toBe("published");
  });

  it("only links mentions whose URN is verified", async () => {
    const d = approvedDraft({
      content: "NASA and ESA released new data.\n\nSource: https://example.org/raft",
      mentions: [
        { name: "NASA", urn: "urn:li:organization:1", verified: true },
        { name: "ESA", urn: "urn:li:organization:2", verified: false },
      ],
    });
    const { repo } = memoryRepo(d);
    const { gw, calls } = gateway([{ kind: "success", postUrn: "urn:li:share:1", status: 201 }]);
    await publishSchedule(schedule, { repo, linkedin: gw });
    expect(calls[0]).toContain("@[NASA](urn:li:organization:1)");
    expect(calls[0]).not.toContain("urn:li:organization:2");
  });

  it("re-schedules retryable failures with backoff, and gives up after the max attempts", async () => {
    const now = () => new Date("2026-11-28T10:00:00Z");
    const a = memoryRepo(approvedDraft());
    const r1 = await publishSchedule({ ...schedule, attempts: 1 }, { repo: a.repo, linkedin: gateway([{ kind: "retryable", status: 429, error: "rate limited" }]).gw, now });
    expect(r1.status).toBe("retry_scheduled");
    expect(a.state.schedule.at(-1)?.patch).toMatchObject({ status: "scheduled", scheduled_for: "2026-11-28T10:05:00.000Z" });

    const b = memoryRepo(approvedDraft());
    const r2 = await publishSchedule({ ...schedule, attempts: MAX_ATTEMPTS }, { repo: b.repo, linkedin: gateway([{ kind: "retryable", status: 429, error: "rate limited" }]).gw, now });
    expect(r2.status).toBe("failed");
  });

  it("never auto-retries ambiguous outcomes — it asks a human to check", async () => {
    const { repo, state } = memoryRepo(approvedDraft());
    const r = await publishSchedule(schedule, { repo, linkedin: gateway([{ kind: "ambiguous", status: 500, error: "server error" }]).gw });
    expect(r.status).toBe("needs_attention");
    expect(state.schedule.at(-1)?.patch.status).toBe("needs_attention");
    expect(state.inserted).toHaveLength(0);
    expect(state.attempts.at(-1)?.outcome).toBe("ambiguous");
  });

  it("marks permanent failures as failed and does not record a publication", async () => {
    const { repo, state } = memoryRepo(approvedDraft());
    const r = await publishSchedule(schedule, { repo, linkedin: gateway([{ kind: "permanent", status: 403, error: "ACCESS_DENIED" }]).gw });
    expect(r.status).toBe("failed");
    expect(state.inserted).toHaveLength(0);
    expect(state.draftStatus.at(-1)).toBe("failed");
  });

  it("falls back to generated card image when draft has no source image or has a social icon URL", async () => {
    let mediaPassed: unknown = null;
    const gw: LinkedInGateway = {
      getAccess: async () => ({ ok: true, accessToken: "tok", memberUrn: "urn:li:person:me" }),
      uploadImage: async () => ({ ok: false, reason: "should not be called for social icon" }),
      uploadGeneratedCard: async () => ({ ok: true, imageUrn: "urn:li:image:card99" }),
      createPost: async (_t, _a, _c, media) => {
        mediaPassed = media;
        return { kind: "success", postUrn: "urn:li:share:55", status: 201 };
      },
      postUrl: (urn) => `https://www.linkedin.com/feed/update/${urn}/`,
    };
    const d = approvedDraft({
      title: "FrontierCS 2",
      image_url: "https://arxiv.org/static/browse/0.3.4/images/icons/social/bibsonomy.png",
    });
    const { repo } = memoryRepo(d);
    const r = await publishSchedule(schedule, { repo, linkedin: gw });
    expect(r.status).toBe("published");
    expect(mediaPassed).toEqual({ id: "urn:li:image:card99", altText: "FrontierCS 2" });
  });

  it("does not publish when LinkedIn is not connected (pending integration)", async () => {
    const { repo, state } = memoryRepo(approvedDraft());
    const { gw, calls } = gateway([], { ok: false, reason: "LinkedIn account is not connected" });
    const r = await publishSchedule(schedule, { repo, linkedin: gw });
    expect(r.status).toBe("needs_attention");
    expect(calls).toHaveLength(0);
    expect(state.schedule.at(-1)?.patch.status).toBe("needs_attention");
  });
});

describe("nextOptimalSlot", () => {
  it("picks Tuesday 09:00 IST when approved on a Sunday afternoon", () => {
    // 2026-11-29 is a Sunday
    const slot = nextOptimalSlot({
      now: new Date("2026-11-29T11:20:00Z"), // 16:50 IST Sunday
      timeZone: "Asia/Kolkata",
      defaultPublishHour: 9,
      targetPostsPerWeek: 2,
      occupiedAt: [],
    });
    expect(utcToLocalInput(slot.toISOString(), "Asia/Kolkata")).toBe("2026-12-01T09:00"); // Tuesday
  });

  it("spaces a second approved post at least 48h away (Tuesday -> Thursday) at 2 posts/week", () => {
    const first = nextOptimalSlot({
      now: new Date("2026-11-29T11:20:00Z"),
      timeZone: "Asia/Kolkata",
      defaultPublishHour: 9,
      targetPostsPerWeek: 2,
      occupiedAt: [],
    });
    const second = nextOptimalSlot({
      now: new Date("2026-11-29T11:20:00Z"),
      timeZone: "Asia/Kolkata",
      defaultPublishHour: 9,
      targetPostsPerWeek: 2,
      occupiedAt: [first.toISOString()],
    });
    expect(utcToLocalInput(second.toISOString(), "Asia/Kolkata")).toBe("2026-12-03T09:00"); // Thursday
  });

  it("uses Monday–Friday when targetPostsPerWeek is 5", () => {
    const slot = nextOptimalSlot({
      now: new Date("2026-11-29T11:20:00Z"), // Sunday
      timeZone: "Asia/Kolkata",
      defaultPublishHour: 9,
      targetPostsPerWeek: 5,
      occupiedAt: [],
    });
    expect(utcToLocalInput(slot.toISOString(), "Asia/Kolkata")).toBe("2026-11-30T09:00"); // Monday
  });

  it("never picks a slot less than 30 minutes from now", () => {
    // Tuesday 08:45 IST -> should not pick Tuesday 09:00 (only 15m away), should pick Wednesday or Thursday
    const slot = nextOptimalSlot({
      now: new Date("2026-12-01T03:15:00Z"), // 08:45 IST Tuesday
      timeZone: "Asia/Kolkata",
      defaultPublishHour: 9,
      targetPostsPerWeek: 2,
      occupiedAt: [],
    });
    expect(slot.getTime()).toBeGreaterThan(new Date("2026-12-01T03:45:00Z").getTime());
    expect(utcToLocalInput(slot.toISOString(), "Asia/Kolkata")).toBe("2026-12-02T09:00"); // Wednesday
  });

  it("fits exactly 3 posts/week on Tue/Wed/Thu at 10:00 IST", () => {
    const now = new Date("2026-12-25T10:00:00Z"); // Friday 15:30 IST
    const occupiedAt: string[] = [];
    const picks: string[] = [];
    for (let i = 0; i < 4; i++) {
      const slot = nextOptimalSlot({ now, timeZone: "Asia/Kolkata", defaultPublishHour: 10, defaultPublishMinute: 0, targetPostsPerWeek: 3, occupiedAt });
      occupiedAt.push(slot.toISOString());
      picks.push(utcToLocalInput(slot.toISOString(), "Asia/Kolkata"));
    }
    expect(picks).toEqual(["2026-12-29T10:00", "2026-12-30T10:00", "2026-12-31T10:00", "2027-01-05T10:00"]);
  });
});

describe("first-party click tracker", () => {
  it("filters LinkedInBot, crawlers, and CLI clients while allowing real browsers", () => {
    expect(isBotUserAgent("LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)")).toBe(true);
    expect(isBotUserAgent("curl/8.5.0")).toBe(true);
    expect(isBotUserAgent("")).toBe(true);
    expect(isBotUserAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")).toBe(false);
  });

  it("counts unique vs repeat visitor clicks accurately", () => {
    const h1 = computeVisitorHash("203.0.113.1", "Mozilla/5.0 Chrome/131", "salt");
    const h2 = computeVisitorHash("203.0.113.2", "Mozilla/5.0 Safari/18", "salt");
    const s1 = recordClickInStats(undefined, h1, "2026-12-06T10:00:00Z");
    const s2 = recordClickInStats(s1, h1, "2026-12-06T10:01:00Z"); // repeat click by same reader
    const s3 = recordClickInStats(s2, h2, "2026-12-06T10:02:00Z"); // new reader
    expect(s3.total_clicks).toBe(3);
    expect(s3.unique_clicks).toBe(2);
  });

  it("rewrites source URLs to /go/{draftId}/{idx} on production APP_URL without altering approval hash", () => {
    const raw = "Body text.\n\nSource: https://arxiv.org/abs/2612.00001\n\n#AIResearch";
    const rewritten = rewriteLinksForTracking(raw, "https://link-adin.vercel.app/", "d1-uuid", ["https://arxiv.org/abs/2612.00001"]);
    expect(rewritten).toContain("https://link-adin.vercel.app/go/d1-uuid/0");
    expect(rewritten).not.toContain("https://arxiv.org/abs/2612.00001");
    // Leaves localhost untouched
    expect(rewriteLinksForTracking(raw, "http://localhost:3000", "d1-uuid", ["https://arxiv.org/abs/2612.00001"])).toBe(raw);
  });
});

describe("4:5 portrait infographic renderer (1080x1350)", () => {
  it("renders a valid 1080x1350 PNG buffer for structured comparison and stats cards", async () => {
    const buf = await renderEditorialCardPng({
      pillar: "AI and Machine Learning",
      title: "Speculative Routing Cuts Inference Cost by 66%",
      takeaway: "Routing easy tokens to a 3B draft model cuts p99 latency.",
      sourceName: "GitHub Engineering",
      spec: {
        layout: "comparison",
        eyebrow: "AI INFRASTRUCTURE",
        headline: "Cutting Code Completion Cost by 66%",
        subheadline: "Why single-model inference wastes GPU memory on boilerplate tokens",
        hero_stat: { value: "66%", label: "Lower serving cost at identical acceptance rate" },
        old_way: { title: "Monolithic Frontier Model", points: ["Every token hits a 70B+ dense model", "380ms p95 tail latency under burst load"] },
        new_way: { title: "Speculative Tiered Routing", points: ["80% of boilerplate served by quantized 3B model", "140ms p95 latency with lossless fallback"] },
        items: [],
        footer_takeaway: "Route by token entropy before scaling GPU clusters",
      },
    });
    const bytes = new Uint8Array(buf);
    // PNG magic header: 89 50 4E 47
    expect(bytes[0]).toBe(0x89);
    expect(bytes[1]).toBe(0x50);
    expect(bytes[2]).toBe(0x4e);
    expect(bytes[3]).toBe(0x47);
    // IHDR width (bytes 16..19) = 1080, height (bytes 20..23) = 1350
    const view = new DataView(buf);
    expect(view.getUint32(16, false)).toBe(1080);
    expect(view.getUint32(20, false)).toBe(1350);
    expect(bytes.byteLength).toBeGreaterThan(20_000);

    const flowBuf = await renderEditorialCardPng({
      pillar: "Engineering and Building",
      title: "Code-Driven Video Synthesis",
      takeaway: "Generating scene animation scripts instead of pixels.",
      sourceName: "Simon Willison",
      spec: {
        layout: "flow",
        eyebrow: "AI ARCHITECTURE",
        headline: "How Astra Animates Video via Code",
        subheadline: "Replacing raw frame diffusion with deterministic scene code.",
        hero_stat: null,
        old_way: null,
        new_way: null,
        items: [
          { badge: "01", title: "Static keyframes", detail: "Render high-detail reference stills first." },
          { badge: "02", title: "Programmatic motion", detail: "Write Python or JS animation scripts between scenes." },
        ],
        footer_takeaway: "Code generation gives video models structural repeatability.",
      },
    });
    const flowView = new DataView(flowBuf);
    expect(flowView.getUint32(16, false)).toBe(1080);
    expect(flowView.getUint32(20, false)).toBe(1350);
  });
});

describe("exact 08:45 IST scheduling, Wednesday PDF carousel, first comment & XLSX import", () => {
  it("schedules 08:45 IST (03:15 UTC) on weekdays and skips weekends", () => {
    const slot = nextOptimalSlot({
      now: new Date("2026-12-18T10:00:00Z"), // Friday 15:30 IST
      timeZone: "Asia/Kolkata",
      defaultPublishHour: 8,
      defaultPublishMinute: 45,
      targetPostsPerWeek: 5,
      occupiedAt: [],
    });
    // Next weekday after Friday is Monday 2026-12-21 at 08:45 IST = 03:15 UTC
    expect(slot.toISOString()).toBe("2026-12-21T03:15:00.000Z");
    expect(utcToLocalInput(slot.toISOString(), "Asia/Kolkata")).toBe("2026-12-21T08:45");
  });

  it("drops carousel slides with unsupported numeric tokens and returns null when < 5 valid slides remain", () => {
    const spec: CarouselSpec = {
      title: "Cloudflare Security Audit",
      slides: [
        { kind: "cover", headline: "Deterministic AI Audits", body: "Why scripts beat free-roaming agents." },
        { kind: "stat", headline: "Blind Catch Rate", body: "Caught 7 of 10 bugs.", stat: { value: "7/10", label: "Historical bugs caught" } },
        { kind: "stat", headline: "Hallucinated Metric", body: "Cut latency by 99.4%.", stat: { value: "99.4%", label: "Unsupported stat" } },
        { kind: "point", headline: "Repeatable Spend", body: "Typical runs cost $15 to $100." },
        { kind: "point", headline: "Split Safely", body: "Divide code into review units." },
        { kind: "closing", headline: "Save this guide", body: "Keep control scripts in plain code." },
      ],
    };
    const filtered = filterVerifiedCarouselSlides(spec, "It caught 7 of 10 bugs for $15 to $100.", {
      key_findings: [{ finding: "Caught 7/10 historical bugs", source_id: "S1", quote: "caught 7 out of 10", quote_verified: true }],
      sources: [],
    });
    expect(filtered).not.toBeNull();
    expect(filtered!.slides).toHaveLength(5);
    expect(filtered!.slides.some((s) => s.headline.includes("Hallucinated"))).toBe(false);

    const tooFew = filterVerifiedCarouselSlides(
      { ...spec, slides: spec.slides.slice(0, 4) },
      "No stats here.",
      { key_findings: [], sources: [] },
    );
    expect(tooFew).toBeNull();
  });

  it("renders a multi-page 540x675 carousel PDF with valid %PDF header and matching page count", async () => {
    const spec: CarouselSpec = {
      title: "Sample Carousel",
      slides: [
        { kind: "cover", headline: "Deterministic Pipelines", body: "One slide per core idea." },
        { kind: "stat", headline: "Catch Rate", body: "Tested across real services.", stat: { value: "7/10", label: "Verified findings" } },
        { kind: "compare", headline: "Before vs Now", body: "Keep orchestration deterministic.", left: { title: "Before", points: ["Unbounded loop"] }, right: { title: "Now", points: ["Script planner"] } },
        { kind: "point", headline: "Read-only Checks", body: "Separate analysis from orchestration." },
        { kind: "closing", headline: "Save for reference", body: "Save this for later." },
      ],
    };
    const { pdfBytes } = await renderCarouselPdf(spec, { authorLabel: "Editorial Desk" });
    const magic = new TextDecoder().decode(pdfBytes.slice(0, 5));
    expect(magic).toBe("%PDF-");
    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBe(5);
  });

  it("publishes with image media on Wednesday (no PDF carousels) and keeps published status when first comment fails", async () => {
    let mediaUsed: unknown = null;
    let commentSent = "";
    const wednesdayMorning = new Date("2026-12-16T04:30:00Z"); // Wednesday 10:00 IST
    const baseDraft = approvedDraft({
      title: "Wednesday Project Deep-Dive",
      image_url: "https://ex.com/hero.png",
      source_urls: ["https://github.com/Adityavardhanjain/LinkAdin"],
      carousel: { pdf_url: "https://sb.ex/carousel.pdf", title: "Should Be Ignored" },
      first_comment: "Extra verified detail from S1.",
      first_comment_enabled: true,
    });

    const { repo } = memoryRepo(baseDraft);
    const gw: LinkedInGateway = {
      getAccess: async () => ({ ok: true, accessToken: "tok", memberUrn: "urn:li:person:me" }),
      uploadCarousel: async () => {
        throw new Error("uploadCarousel must not be called");
      },
      uploadImage: async () => ({ ok: true, imageUrn: "urn:li:image:img1" }),
      createPost: async (_t, _a, _c, media) => {
        mediaUsed = media;
        return { kind: "success", postUrn: "urn:li:share:900", status: 201 };
      },
      createComment: async (_t, _a, _p, text) => {
        commentSent = text;
        return { ok: false, status: 403, reason: "Denied" };
      },
      postUrl: (urn) => `https://www.linkedin.com/feed/update/${urn}/`,
    };

    const res = await publishSchedule(schedule, { repo, linkedin: gw, now: () => wednesdayMorning });
    expect(res.status).toBe("published");
    expect(mediaUsed).toEqual({ id: "urn:li:image:img1", altText: "Wednesday Project Deep-Dive" });
    expect(commentSent).toContain("Extra verified detail from S1.");
    expect(commentSent).toContain("Source: https://github.com/Adityavardhanjain/LinkAdin");
  });

  it("rotates public GitHub repos, picks uncovered source modules, and schedules next Wednesday 10:00 IST", () => {
    const repos = [
      { owner: "Adityavardhanjain", name: "LinkAdin", fullName: "Adityavardhanjain/LinkAdin", description: "LinkedIn engine", language: "TypeScript", stars: 5, htmlUrl: "https://github.com/Adityavardhanjain/LinkAdin", defaultBranch: "main", pushedAt: "2026-12-31T00:00:00Z", isFork: false },
      { owner: "Adityavardhanjain", name: "WikiCrawl", fullName: "Adityavardhanjain/WikiCrawl", description: "Wiki graph", language: "TypeScript", stars: 32, htmlUrl: "https://github.com/Adityavardhanjain/WikiCrawl", defaultBranch: "main", pushedAt: "2026-12-29T00:00:00Z", isFork: false },
      { owner: "Adityavardhanjain", name: "vscode", fullName: "Adityavardhanjain/vscode", description: "Fork", language: "TypeScript", stars: 0, htmlUrl: "https://github.com/Adityavardhanjain/vscode", defaultBranch: "main", pushedAt: "2026-12-30T00:00:00Z", isFork: true },
    ];
    expect(selectNextProjectRepo(repos, [])?.name).toBe("WikiCrawl");
    expect(
      selectNextProjectRepo(repos, [
        { repo: "Adityavardhanjain/WikiCrawl", modulePath: "src/lib/crawler.ts", createdAt: "2026-12-30T00:00:00Z" },
      ])?.name,
    ).toBe("LinkAdin");

    const mod = pickSpotlightModulePath(
      [
        { path: "tests/core.test.ts", type: "blob", size: 4000 },
        { path: "next.config.ts", type: "blob", size: 1200 },
        { path: "src/server/services/verification/rules.ts", type: "blob", size: 8000 },
        { path: "src/server/services/dedup/index.ts", type: "blob", size: 5000 },
      ],
      ["src/server/services/verification/rules.ts"],
    );
    expect(mod).toBe("src/server/services/dedup/index.ts");

    const wed = nextWednesdaySlot(new Date("2027-01-01T16:30:00Z"), "Asia/Kolkata", 10, 0);
    expect(utcToLocalInput(wed.toISOString(), "Asia/Kolkata")).toBe("2027-01-06T10:00");
  });

  it("parses LinkedIn XLSX TOP POSTS side-by-side tables and merges Impressions + Engagements by Post URL", () => {
    const workbookXml = `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="TOP POSTS" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const relsXml = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
    const sharedXml = `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Post URL</t></si><si><t>Post publish date</t></si><si><t>Engagements</t></si><si><t>Impressions</t></si><si><t>https://www.linkedin.com/feed/update/urn:li:share:7538820324109291521/</t></si><si><t>12/16/2026</t></si></sst>`;
    const sheetXml = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
      <row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" t="s"><v>2</v></c><c r="E2" t="s"><v>0</v></c><c r="F2" t="s"><v>1</v></c><c r="G2" t="s"><v>3</v></c></row>
      <row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3" t="s"><v>5</v></c><c r="C3"><v>42</v></c><c r="E3" t="s"><v>4</v></c><c r="F3" t="s"><v>5</v></c><c r="G3"><v>1850</v></c></row>
    </sheetData></worksheet>`;

    const xlsxBytes = zipSync({
      "xl/workbook.xml": strToU8(workbookXml),
      "xl/_rels/workbook.xml.rels": strToU8(relsXml),
      "xl/sharedStrings.xml": strToU8(sharedXml),
      "xl/worksheets/sheet1.xml": strToU8(sheetXml),
    });

    const sheets = readXlsxSheets(xlsxBytes);
    expect(Object.keys(sheets)).toEqual(["TOP POSTS"]);
    const extracted = extractPostMetricRows(sheets["TOP POSTS"]);
    expect(extracted).toEqual([
      {
        postUrl: "https://www.linkedin.com/feed/update/urn:li:share:7538820324109291521/",
        impressions: 1850,
        reactions: null,
        comments: null,
        reposts: null,
        membersReached: null,
        engagements: 42,
      },
    ]);
  });

  it("parses public LinkedIn Schema.org JSON-LD metrics including @graph and returns null when absent", () => {
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({
      "@context": "http://schema.org",
      "@type": "SocialMediaPosting",
      "@id": "https://www.linkedin.com/posts/example-123",
      commentCount: 2,
      author: {
        interactionStatistic: {
          "@type": "InteractionCounter",
          interactionType: "http://schema.org/FollowAction",
          userInteractionCount: 8954,
        },
      },
      interactionStatistic: [
        { "@type": "InteractionCounter", interactionType: "http://schema.org/LikeAction", userInteractionCount: 12 },
        { "@type": "InteractionCounter", interactionType: "https://schema.org/CommentAction", userInteractionCount: 2 },
      ],
    })}</script></head></html>`;

    expect(parseLinkedInPublicJsonLd(html)).toEqual({
      reactions: 12,
      comments: 2,
      reposts: null,
      authorFollowers: 8954,
      canonicalUrl: "https://www.linkedin.com/posts/example-123",
    });

    const graphHtml = `<script type='application/ld+json'>${JSON.stringify({
      "@graph": [
        { "@type": "WebPage", name: "Post" },
        {
          "@type": "SocialMediaPosting",
          commentCount: 3,
          interactionStatistic: [
            { interactionType: "http://schema.org/LikeAction", userInteractionCount: 7 },
            { interactionType: "https://schema.org/ShareAction", userInteractionCount: 1 },
          ],
        },
      ],
    })}</script>`;

    expect(parseLinkedInPublicJsonLd(graphHtml)).toEqual({
      reactions: 7,
      comments: 3,
      reposts: 1,
      authorFollowers: null,
      canonicalUrl: null,
    });

    expect(parseLinkedInPublicJsonLd("<html><body>No JSON-LD here</body></html>")).toBeNull();
  });

  it("disables own-post first comment by default unless LINKEDIN_FIRST_COMMENT=on", () => {
    const prev = process.env.LINKEDIN_FIRST_COMMENT;
    try {
      delete process.env.LINKEDIN_FIRST_COMMENT;
      expect(env.firstCommentEnabled()).toBe(false);
      process.env.LINKEDIN_FIRST_COMMENT = "off";
      expect(env.firstCommentEnabled()).toBe(false);
      process.env.LINKEDIN_FIRST_COMMENT = "on";
      expect(env.firstCommentEnabled()).toBe(true);
      process.env.LINKEDIN_FIRST_COMMENT = "ON";
      expect(env.firstCommentEnabled()).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.LINKEDIN_FIRST_COMMENT;
      else process.env.LINKEDIN_FIRST_COMMENT = prev;
    }
  });

  it("builds native LinkedIn instant-repost payload with empty commentary by default and posts via resharePost", async () => {
    const payload = buildResharePayload("urn:li:person:me", "urn:li:share:7538820324109291521");
    expect(payload.reshareContext).toEqual({ parent: "urn:li:share:7538820324109291521" });
    expect(payload.author).toBe("urn:li:person:me");
    expect(payload.commentary).toBe("");

    let sentBody = "";
    const fetchMock: FetchLike = async (_url, init) => {
      sentBody = String(init?.body ?? "");
      return new Response("", { status: 201, headers: { "x-restli-id": "urn:li:share:9999999999" } });
    };
    const outcome = await resharePost(
      {
        accessToken: "tok",
        apiVersion: "202611",
        authorUrn: "urn:li:person:me",
        parentUrn: "urn:li:share:7538820324109291521",
      },
      fetchMock,
    );
    expect(outcome).toEqual({ kind: "success", postUrn: "urn:li:share:9999999999", status: 201 });
    expect(JSON.parse(sentBody).reshareContext).toEqual({ parent: "urn:li:share:7538820324109291521" });
    expect(JSON.parse(sentBody).commentary).toBe("");
  });

  it("selects older posts round-robin by fewest reposts then highest engagement, respecting 24h min age, 5d cooldown, and 2/day cap", () => {
    const now = new Date("2026-12-21T08:00:00Z"); // 13:30 IST
    const base = (over: Partial<RepostCandidate>): RepostCandidate => ({
      publishedPostId: "p1",
      draftId: "d1",
      linkedinPostUrn: "urn:li:share:1001",
      content: "Original post text",
      publishedAt: "2026-12-10T03:15:00Z",
      reactions: 10,
      comments: 0,
      reposts: 0,
      repostHistory: [],
      ...over,
    });

    const tooFresh = base({ publishedPostId: "fresh", linkedinPostUrn: "urn:li:share:2001", publishedAt: "2026-12-21T03:15:00Z", reactions: 50 });
    const onCooldown = base({
      publishedPostId: "cool",
      linkedinPostUrn: "urn:li:share:2002",
      reactions: 40,
      repostHistory: [{ reposted_at: "2026-12-19T08:00:00Z", repost_urn: "urn:li:share:9001", commentary: "hi" }],
    });
    const bestUnreposted = base({ publishedPostId: "best", linkedinPostUrn: "urn:li:share:2003", reactions: 24, comments: 1 });
    const lowerUnreposted = base({ publishedPostId: "low", linkedinPostUrn: "urn:li:share:2004", reactions: 12 });

    const pick1 = selectNextRepostCandidate([tooFresh, onCooldown, lowerUnreposted, bestUnreposted], {
      now,
      timeZone: "Asia/Kolkata",
      maxRepostsPerDay: 2,
      minAgeHours: 24,
      cooldownDays: 5,
    });
    expect(pick1.candidate?.publishedPostId).toBe("best");
    expect(pick1.repostsToday).toBe(0);

    // Once 2 reposts have happened today in IST, daily cap stops further reposts.
    const capped = selectNextRepostCandidate(
      [
        base({
          publishedPostId: "r1",
          linkedinPostUrn: "urn:li:share:3001",
          repostHistory: [{ reposted_at: "2026-12-21T08:00:00Z", repost_urn: "urn:li:share:9101", commentary: "a" }],
        }),
        base({
          publishedPostId: "r2",
          linkedinPostUrn: "urn:li:share:3002",
          repostHistory: [{ reposted_at: "2026-12-21T13:00:00Z", repost_urn: "urn:li:share:9102", commentary: "b" }],
        }),
        bestUnreposted,
      ],
      { now: new Date("2026-12-21T14:00:00Z"), timeZone: "Asia/Kolkata", maxRepostsPerDay: 2 },
    );
    expect(capped.candidate).toBeNull();
    expect(capped.repostsToday).toBe(2);

    const sanitized = sanitizeRepostCommentary("Still relevant today — check https://example.com #AI");
    expect(sanitized).not.toContain("https://");
    expect(sanitized).not.toContain("#AI");
    expect(sanitized).not.toContain("—");
    expect(sanitizeRepostCommentary("short")).toBe("Worth revisiting this breakdown.");
  });

  it("sanitizes public showcase posts with safe non-UUID slugs and HTTPS-only URLs", () => {
    const out = sanitizeShowcasePosts([
      {
        content: "PyTorch 2.16 drops TorchScript.\n\nMigration details here.",
        published_at: "2026-12-21T03:25:23Z",
        format: "technical_insight",
        post_url: "https://www.linkedin.com/feed/update/urn:li:share:7540618389086420993/",
        pillar_name: "AI and Machine Learning",
        draft_title: "PyTorch 2.16.0: The End of TorchScript",
        image_url: "https://cdn.example.com/hero.jpg",
        carousel_pdf_url: "https://sb.example.com/carousel.pdf",
        image_origin: "editorial_photo",
      },
      {
        content: "Second post body without draft title",
        published_at: "2026-12-22T04:30:00Z",
        format: null,
        post_url: "http://evil.example.com/phish",
        pillar_name: null,
        image_url: "javascript:alert(1)",
        carousel_pdf_url: null,
        image_origin: "fallback_poster",
      },
    ]);
    expect(out[0]).toMatchObject({
      slug: "post-1",
      title: "PyTorch 2.16.0: The End of TorchScript",
      publishedDate: "2026-12-21",
      pillar: "AI and Machine Learning",
      mediaKind: "Carousel PDF",
      postUrl: "https://www.linkedin.com/feed/update/urn:li:share:7540618389086420993/",
      imageUrl: "https://cdn.example.com/hero.jpg",
      carouselPdfUrl: "https://sb.example.com/carousel.pdf",
    });
    expect(out[1]).toMatchObject({
      slug: "post-2",
      title: "Second post body without draft title",
      pillar: "Engineering",
      mediaKind: "Infographic Card",
      postUrl: null,
      imageUrl: null,
      carouselPdfUrl: null,
    });
  });
});
