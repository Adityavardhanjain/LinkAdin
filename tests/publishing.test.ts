import { describe, expect, it, vi } from "vitest";
import { contentHash } from "@/lib/crypto";
import { composeFinalPost, escapeLittleText, toLittleText } from "@/server/services/publishing/compose";
import { computeVisitorHash, isBotUserAgent, recordClickInStats, rewriteLinksForTracking } from "@/server/services/publishing/click-tracker";
import { buildAuthorizationUrl, buildPostPayload, createPost, getPostMetric, type FetchLike } from "@/server/services/publishing/linkedin-client";
import { checkPublishable, MAX_ATTEMPTS, publishSchedule, type LinkedInGateway, type PublishableDraft, type PublishRepo } from "@/server/services/publishing/publisher";
import { renderEditorialCardPng } from "@/server/services/publishing/card-image";
import { nextOptimalSlot } from "@/server/services/publishing/schedule-slot";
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
