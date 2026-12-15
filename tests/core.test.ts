import { describe, expect, it } from "vitest";
import { computeResearchQuality, isPrimaryArtifactUrl, verifyQuote } from "@/server/services/research/evidence";
import { parseFeed } from "@/server/services/research/connectors/feed-parser";
import { extractPage, pickBestSrcsetUrl, unwrapImageOptimizerUrl } from "@/server/services/research/extract";
import { findEditorialPhoto, simplifyPhotoQuery } from "@/server/services/research/editorial-photo";
import { isCleanEditorialImageDimension, parseImageHeaderDimensions } from "@/server/services/research/image-validator";
import { computeEditDiff, aggregateRemovedPhrases } from "@/server/services/writing/edit-diff";
import { appendSources, buildWriterSystemPrompt, buildWriterUserPrompt, sanitizePostBody, selectNextCadence } from "@/server/services/writing/prompts";
import { runTwoStepWrite } from "@/server/pipeline/generate";
import { resolveGeminiCandidateModels } from "@/server/llm";
import { getLlmRoleWarnings } from "@/lib/env";
import { parseBulkPastPosts } from "@/lib/sample-import";
import { buildMeasuredPosts, buildStyleLearningPatch } from "@/server/pipeline/learn";
import { rewriteLinksForTracking } from "@/server/services/publishing/click-tracker";
import type { LlmClient } from "@/server/llm/types";
import { findMentionCandidates, sanitizeHashtags, validateMentions } from "@/server/services/hashtags-mentions";
import { contentHash, decryptSecret, encryptSecret } from "@/lib/crypto";
import { extractJson } from "@/server/llm/json";
import { DEFAULT_STYLE } from "@/server/defaults";
import type { AccountRegistryEntry, PostMetrics, StyleProfile } from "@/lib/types";

const SOURCE = `We find that keeping per-channel scales in 8-bit precision while quantizing weights to 2 bits preserves 98.7% of baseline accuracy on long-context retrieval. Degradation is concentrated in multi-step arithmetic tasks.`;

describe("verifyQuote (anti-fabrication)", () => {
  it("accepts verbatim quotes, tolerating case, curly quotes and whitespace", () => {
    expect(verifyQuote("preserves 98.7% of baseline accuracy on long-context retrieval", SOURCE).verified).toBe(true);
    expect(verifyQuote("Degradation  is concentrated in multi-step arithmetic tasks", SOURCE).verified).toBe(true);
  });

  it("rejects invented or altered quotes", () => {
    expect(verifyQuote("preserves 99.9% of baseline accuracy on long-context retrieval", SOURCE).verified).toBe(false);
    expect(verifyQuote("The method outperforms all prior quantization approaches on every benchmark", SOURCE).verified).toBe(false);
    expect(verifyQuote("", SOURCE).verified).toBe(false);
  });

  it("requires exact matches for very short quotes", () => {
    expect(verifyQuote("2 bits", SOURCE).verified).toBe(true);
    expect(verifyQuote("3 bits", SOURCE).verified).toBe(false);
  });
});

describe("computeResearchQuality", () => {
  it("rewards retrieved primary sources, verified findings and corroboration", () => {
    const strong = computeResearchQuality({ primaryCredibility: "primary", primaryFetched: true, preprint: false, verifiedFindings: 4, totalFindings: 4, independentSourcesFetched: 2, referencesPrimaryArtifact: true });
    const weak = computeResearchQuality({ primaryCredibility: "community", primaryFetched: false, preprint: false, verifiedFindings: 0, totalFindings: 3, independentSourcesFetched: 0, referencesPrimaryArtifact: false });
    expect(strong.score).toBeGreaterThanOrEqual(80);
    expect(weak.score).toBeLessThan(20);
    expect(strong.explanation.length).toBeGreaterThan(0);
  });

  it("penalises unverified findings and preprints", () => {
    const base = { primaryCredibility: "primary" as const, primaryFetched: true, verifiedFindings: 3, totalFindings: 3, independentSourcesFetched: 0, referencesPrimaryArtifact: true, preprint: false };
    expect(computeResearchQuality({ ...base, preprint: true }).score).toBe(computeResearchQuality(base).score - 5);
    expect(computeResearchQuality({ ...base, totalFindings: 5 }).score).toBeLessThan(computeResearchQuality(base).score);
  });

  it("identifies primary artifact URLs", () => {
    expect(isPrimaryArtifactUrl("https://arxiv.org/abs/2411.01234")).toBe(true);
    expect(isPrimaryArtifactUrl("https://github.com/duckdb/duckdb/releases/tag/v1.0.0")).toBe(true);
    expect(isPrimaryArtifactUrl("https://github.com/")).toBe(false);
    expect(isPrimaryArtifactUrl("https://randomblog.example/post")).toBe(false);
  });
});

describe("feed parsing", () => {
  it("parses RSS 2.0", () => {
    const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>X</title>
      <item><title>First &amp; best</title><link>https://ex.com/a</link><pubDate>Tue, 24 Nov 2026 10:00:00 GMT</pubDate><dc:creator>Ada</dc:creator><description><![CDATA[<p>Hello <b>world</b></p>]]></description><guid>a1</guid></item>
      <item><title>Second</title><link>https://ex.com/b</link></item></channel></rss>`;
    const items = parseFeed(xml);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ title: "First & best", link: "https://ex.com/a", authors: ["Ada"], summary: "Hello world" });
    expect(items[0].published).toBe("2026-11-24T10:00:00.000Z");
    expect(items[1].published).toBeNull();
  });

  it("parses Atom (arXiv style) with alternate links and multiple authors", () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2411.01234v1</id><title>A  Paper</title><published>2026-11-20T00:00:00Z</published><summary>Abstract text.</summary><author><name>A. One</name></author><author><name>B. Two</name></author><link href="http://arxiv.org/abs/2411.01234v1" rel="alternate" type="text/html"/><link title="pdf" href="http://arxiv.org/pdf/2411.01234v1" rel="related"/></entry></feed>`;
    const [e] = parseFeed(xml);
    expect(e).toMatchObject({ title: "A Paper", link: "http://arxiv.org/abs/2411.01234v1", authors: ["A. One", "B. Two"], summary: "Abstract text." });
  });

  it("parses RSS 1.0 (RDF)", () => {
    const xml = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"><item rdf:about="https://nature.example/x"><title>Discovery</title><link>https://nature.example/x</link><dc:date>2026-11-25</dc:date></item></rdf:RDF>`;
    const [e] = parseFeed(xml);
    expect(e).toMatchObject({ title: "Discovery", link: "https://nature.example/x" });
  });

  it("rejects non-feed documents", () => {
    expect(() => parseFeed("<html><body>nope</body></html>")).toThrow();
  });
});

describe("extractPage", () => {
  it("prefers <article>, strips scripts/nav/related-posts, resolves srcset full-res images and links", () => {
    const html = `<html><head><title>T</title><meta property="og:image" content="/hero.png"><meta property="article:published_time" content="2026-11-20T08:00:00Z"></head><body><nav>Menu</nav><article><h1>Heading</h1><script>evil()</script><p>Body &amp; text.</p><img src="/fig1-300x169.jpg" srcset="/fig1-400.jpg 400w, /fig1-1400.jpg 1400w" alt="Architecture diagram" width="800" height="400"><div class="related-posts"><img src="/unrelated-card.jpg" width="800" height="400"></div><img src="https://arxiv.org/static/browse/0.3.4/images/icons/social/bibsonomy.png" alt="BibSonomy"><img src="/icon.svg" alt="icon"><a href="/paper.pdf">paper</a></article><footer>foot</footer></body></html>`;
    const p = extractPage(html, "https://site.example/post");
    expect(p.text).toContain("Body & text.");
    expect(p.text).not.toContain("evil");
    expect(p.text).not.toContain("Menu");
    expect(p.links[0].url).toBe("https://site.example/paper.pdf");
    expect(p.publishedAt).toBe("2026-11-20T08:00:00.000Z");
    expect(p.images.map((i) => i.url)).toEqual(["https://site.example/hero.png", "https://site.example/fig1-1400.jpg"]);
    expect(pickBestSrcsetUrl("https://cdn.ex/sm.jpg 320w, https://cdn.ex/hd.jpg 1280w, https://cdn.ex/huge.jpg 4800w")).toBe("https://cdn.ex/hd.jpg");
  });

  it("parses PNG, GIF, JPEG, and WebP headers and rejects tiny or ugly banner dimensions", () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const pv = new DataView(png.buffer);
    pv.setUint32(16, 1200, false);
    pv.setUint32(20, 675, false);
    expect(parseImageHeaderDimensions(png)).toEqual({ format: "png", width: 1200, height: 675 });
    expect(isCleanEditorialImageDimension(1200, 675)).toBe(true);
    expect(isCleanEditorialImageDimension(1400, 180)).toBe(false);
    expect(isCleanEditorialImageDimension(320, 200)).toBe(false);

    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0, 0, 0]);
    expect(parseImageHeaderDimensions(webp)?.format).toBe("webp");
  });

  it("unwraps Astro /_image and Next.js /_next/image optimizer URLs to underlying PNG/JPEG assets", () => {
    expect(
      unwrapImageOptimizerUrl(
        "https://blog.cloudflare.com/_image?href=https%3A%2F%2Fblog.cloudflare.com%2F_emdash%2Fapi%2Fmedia%2Ffile%2Fdiagram.png&w=2400&f=webp",
        "https://blog.cloudflare.com/post/",
      ),
    ).toBe("https://blog.cloudflare.com/_emdash/api/media/file/diagram.png");
    expect(
      unwrapImageOptimizerUrl(
        "https://vercel.com/_next/image?url=%2Fstatic%2Fchart.jpg&w=1200&q=75",
        "https://vercel.com/blog/post",
      ),
    ).toBe("https://vercel.com/static/chart.jpg");
  });

  it("simplifies noisy topic titles into 2-3 visual nouns and resolves validated Openverse photos", async () => {
    expect(simplifyPhotoQuery("GPT-6.3 Astra: Introducing New 3D Modeling & Animation Workflows")).toBe("astra 3d modeling");
    expect(simplifyPhotoQuery("3d animation")).toBe("3d animation");

    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const pv = new DataView(png.buffer);
    pv.setUint32(16, 1280, false);
    pv.setUint32(20, 720, false);

    const fakeFetch: typeof fetch = async (input) => {
      const u = typeof input === "string" ? input : input.toString();
      if (u.startsWith("https://api.openverse.org/")) {
        return new Response(
          JSON.stringify({
            results: [
              { title: "Screenshot of terminal", url: "https://cdn.ex/shot.png", width: 1200, height: 800 },
              { title: "Vibrant 3D Studio Render", url: "https://cdn.ex/render.png", width: 1280, height: 720 },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (u === "https://cdn.ex/render.png") {
        return new Response(png, {
          status: 206,
          headers: { "content-type": "image/png", "content-length": String(png.byteLength) },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const photo = await findEditorialPhoto("3d animation", { fetchImpl: fakeFetch, pexelsApiKey: "", unsplashAccessKey: "" });
    expect(photo).toMatchObject({
      url: "https://cdn.ex/render.png",
      alt: "Vibrant 3D Studio Render",
      width: 1280,
      height: 720,
      format: "png",
    });
  });
});

describe("writing helpers", () => {
  it("sanitizes markdown, inline hashtags, spelled-out percentages, and markdown links", () => {
    expect(sanitizePostBody("## Title\n**Bold** cut costs by sixty-six percent and 65.4 percent [link](https://x.com) #Tag — really\n\n\n\nEnd")).toBe(
      "Title\nBold cut costs by 66% and 65.4% link Tag: really\n\nEnd",
    );
  });

  it("replaces clause dashes and hyphenated ranges contextually without comma splices or lowercase-after-period artefacts", () => {
    // Uppercase after dash -> period
    expect(sanitizePostBody("The queue saturated - Tail latency tripled.")).toBe("The queue saturated. Tail latency tripled.");
    expect(sanitizePostBody("Most benchmarks test throughput — Production fails on tail latency.")).toBe(
      "Most benchmarks test throughput. Production fails on tail latency.",
    );

    // Lowercase after dash -> colon (or capitalized new sentence when a colon already exists)
    expect(sanitizePostBody("The reason is simple - locks serialize every reader.")).toBe(
      "The reason is simple: locks serialize every reader.",
    );
    expect(sanitizePostBody("One rule: measure tail latency - averages hide stalls.")).toBe(
      "One rule: measure tail latency. Averages hide stalls.",
    );

    // Paired parenthetical dashes -> parentheses
    expect(sanitizePostBody("The storage engine — built for local NVMe — avoids lock contention.")).toBe(
      "The storage engine (built for local NVMe) avoids lock contention.",
    );

    // Numeric and unit ranges -> "to"
    expect(sanitizePostBody("Accuracy landed at 50-53% across 2–4 shards with 10-15ms p99 and $10M-$20M budget.")).toBe(
      "Accuracy landed at 50 to 53% across 2 to 4 shards with 10 to 15ms p99 and $10M to $20M budget.",
    );

    // Preserves compound adjectives, model names, ISO dates, and bullet lists
    expect(sanitizePostBody("Tested Llama-3.1-8B with 2-bit per-channel weights on 2026-11-20:\n- first item\n- second item")).toBe(
      "Tested Llama-3.1-8B with 2-bit per-channel weights on 2026-11-20:\n- first item\n- second item",
    );

    // Never leaves ", ," or lowercase-after-period artefacts
    const messy = sanitizePostBody("Bad punctuation, — , fixed cleanly. next sentence starts clean.");
    expect(messy).not.toContain(", ,");
    expect(messy).toBe("Bad punctuation: fixed cleanly. Next sentence starts clean.");
  });

  it("appends clean URL-free native source attribution to avoid LinkedIn outbound-link penalty", () => {
    const one = appendSources("Body", [{ url: "https://github.blog/ai/copilot-fusion", title: "Copilot Fusion Latency | GitHub Blog" }]);
    expect(one).toBe("Body\n\nSource: GitHub Engineering (Copilot Fusion Latency)");
    expect(one).not.toMatch(/https?:\/\//);

    const two = appendSources("Body", [
      { url: "https://blog.cloudflare.com/workers-kv", title: "Cutting KV tail latency by 72%" },
      { url: "https://openai.com/news/o3", title: "Reasoning cost breakdown" },
    ]);
    expect(two).toBe("Body\n\nSources:\n• Cloudflare Engineering (Cutting KV tail latency by 72%)\n• OpenAI (Reasoning cost breakdown)");
    expect(two).not.toMatch(/https?:\/\//);
    expect(appendSources("Body", [])).toBe("Body");
  });

  it("writer prompt carries anti-fabrication rules, 750-1100 char target and active learned rules without dumping avoid lists", () => {
    const style = { ...DEFAULT_STYLE, user_id: "u", personal_context: "", learned_rules: [{ rule: "Cut throat-clearing openers", evidence_count: 3, created_at: "", active: true }, { rule: "Disabled rule", evidence_count: 2, created_at: "", active: false }], suggested_avoid_phrases: [], version: 1 } as StyleProfile;
    const p = buildWriterSystemPrompt(style);
    expect(p).toMatch(/FABRICATED EXPERIENCE FORBIDDEN/);
    expect(p).toMatch(/\[VERIFIED\]/);
    expect(p).toContain("750–1100 characters");
    expect(p).not.toContain("game-changer");
    expect(p).not.toContain("flipped the script");
    expect(p).toContain("Cut throat-clearing openers");
    expect(p).not.toContain("Disabled rule");
    expect(p).toContain("Return ONLY the plain-text post body");
  });

  it("splits generation into a plain-text writer call and a separate JSON metadata call recording both models", async () => {
    const calls: { method: string; purpose?: string; user: string }[] = [];
    const plainPost =
      "I think the interesting part of 2-bit weight quantization is not the compression ratio itself, it is where the errors land. Keeping per-channel scales in 8-bit precision preserves 98.7% of long-context retrieval accuracy while pushing degradation into multi-step arithmetic.";
    const fakeLlm: LlmClient = {
      complete: async (req) => {
        calls.push({ method: "complete", purpose: req.purpose, user: req.messages[0].content });
        return { text: `\`\`\`text\n${plainPost}\n\`\`\``, model: "writer-pro-v1", provider: "openai" };
      },
      completeJson: async (req, schema) => {
        calls.push({ method: "completeJson", purpose: req.purpose, user: req.messages[0].content });
        const parsed = schema.parse({
          title: "Quantization Error Asymmetry",
          format: "technical_insight",
          source_ids: ["S1"],
          claims: [{ claim: "Preserves 98.7% of baseline accuracy on long-context retrieval", source_id: "S1" }],
          hashtags: [{ tag: "MachineLearning", reason: "quantization trade-offs" }],
          mentions: [],
          visual_card: {
            layout: "stats",
            eyebrow: "MODEL COMPRESSION",
            headline: "Where 2-Bit Quantization Loses Accuracy",
            subheadline: "Retrieval holds up while multi-step arithmetic degrades",
            hero_stat: { value: "98.7%", label: "Baseline retrieval accuracy preserved" },
            items: [{ badge: "01", title: "8-bit channel scales", detail: "Protects retrieval accuracy at 2-bit weight precision" }],
            footer_takeaway: "Benchmark task slices, not single-number averages",
          },
        });
        return { data: parsed, model: "meta-fast-v1" };
      },
    };

    const style = { ...DEFAULT_STYLE, user_id: "u", personal_context: "", learned_rules: [], suggested_avoid_phrases: [], version: 1 } as StyleProfile;
    const res = await runTwoStepWrite(fakeLlm, style, {
      topic: { title: "2-bit Quantization Asymmetry", source_name: "Research Blog", published_at: "2026-11-20", user_notes: "" },
      pillar: { name: "AI and Machine Learning", default_hashtags: ["MachineLearning"] },
      format: "technical_insight",
      dossier: {
        sources: [{ id: "S1", url: "https://example.com/q", title: "Quantization Notes", kind: "primary", origin: "topic source", excerpt: SOURCE, fetched: true, published_at: "2026-11-20" }],
        key_findings: [{ finding: "Preserves 98.7% retrieval accuracy", quote: "preserves 98.7% of baseline accuracy on long-context retrieval", source_id: "S1", quote_verified: true }],
        whats_new: "Task-asymmetric error profile",
        limitations: [],
        counterarguments: [],
        implications: [],
        claims_requiring_attention: [],
      },
      personalContext: "",
      samples: [],
      accounts: [],
      recentOpenings: [],
    });

    expect(calls.map((c) => [c.method, c.purpose])).toEqual([
      ["complete", "writer"],
      ["completeJson", "default"],
    ]);
    expect(calls[1].user).toContain(plainPost);
    expect(res.writerModel).toBe("writer-pro-v1");
    expect(res.metadataModel).toBe("meta-fast-v1");
    expect(res.data.post).toBe(plainPost);
    expect(res.data.claims).toHaveLength(1);
    expect(res.data.visual_card?.hero_stat?.value).toBe("98.7%");
  });

  it("warns when writer and evaluator models are identical and refuses silent Gemini failover for writer", () => {
    expect(getLlmRoleWarnings({ writerModel: "gpt-5", evaluatorModel: "gpt-5" })).toHaveLength(1);
    expect(getLlmRoleWarnings({ writerModel: "gpt-5", evaluatorModel: "gpt-5-mini" })).toEqual([]);
    expect(resolveGeminiCandidateModels("gemini-3.1-pro-preview", "writer")).toEqual(["gemini-3.1-pro-preview"]);
    expect(resolveGeminiCandidateModels("gemini-3.6-flash", "default").length).toBeGreaterThan(1);
  });

  it("parses bulk-pasted past LinkedIn posts across --- dividers and double blank lines while keeping single paragraph breaks", () => {
    const withDividers = [
      "First post opening line about Postgres indexing.\n\nSecond paragraph inside the first post.",
      "---",
      "Second post opening line about streaming backpressure.\n\nSecond paragraph inside the second post.",
      "---",
      "Too short",
      "---",
      "First post opening line about Postgres indexing.\n\nSecond paragraph inside the first post.",
    ].join("\n");
    const parsed1 = parseBulkPastPosts(withDividers);
    expect(parsed1).toHaveLength(2);
    expect(parsed1[0].content).toContain("\n\nSecond paragraph inside the first post.");
    expect(parsed1[1].title).toContain("Second post opening line");

    const withDoubleBlankGap =
      "Post A paragraph one with enough length to count.\n\nPost A paragraph two.\n\n\nPost B paragraph one with enough length to count as well.";
    const parsed2 = parseBulkPastPosts(withDoubleBlankGap);
    expect(parsed2).toHaveLength(2);
    expect(parsed2[0].content).toBe("Post A paragraph one with enough length to count.\n\nPost A paragraph two.");
  });

  it("passes a topic note to the writer prompt as the primary angle to lead with", () => {
    const baseInput = {
      topic: { title: "2-bit Quantization", source_name: "Blog", published_at: "2026-11-20", user_notes: "Single-number perplexity hides arithmetic collapse." },
      pillar: { name: "AI and Machine Learning", default_hashtags: ["MachineLearning"] },
      format: "technical_insight" as const,
      dossier: {
        sources: [],
        key_findings: [],
        whats_new: "",
        limitations: [],
        counterarguments: [],
        implications: [],
        claims_requiring_attention: [],
      },
      personalContext: "",
      samples: [],
      accounts: [],
      recentOpenings: [],
    };
    const withTake = buildWriterUserPrompt(baseInput);
    expect(withTake).toContain("PRIMARY ANGLE (lead with this opinion");
    expect(withTake).toContain("Single-number perplexity hides arithmetic collapse.");

    const withoutTake = buildWriterUserPrompt({ ...baseInput, topic: { ...baseInput.topic, user_notes: "" } });
    expect(withoutTake).not.toContain("PRIMARY ANGLE");
  });

  it("rotates day-to-day post cadences away from the immediately preceding post structure", () => {
    const listPost = "Big shift in tooling.\n\n1. Faster cold start.\n\n2. Smaller binary.\n\n3. Simpler config.\n\nWorth watching closely.";
    const afterList = selectNextCadence([listPost]);
    expect(afterList.id).not.toBe("crisp_notes");

    const questionPost = "I think most agent benchmarks test the wrong loop.\n\nProduction failures come from tool permissions rather than raw reasoning.\n\nHow is your team gating write actions right now?";
    const afterQuestion = selectNextCadence([questionPost]);
    expect(afterQuestion.id).not.toBe("debate_take");
  });

  it("skips voice_description and max_length rewrites when no measured posts exist and uses post_metrics as primary signal", () => {
    // Confirm URL-free posts never emit /go shortlinks, so click_stats is never populated on URL-free posts.
    const urlFree = appendSources("Short opinionated take on storage trade-offs.", [
      { url: "https://blog.cloudflare.com/kv", title: "KV Latency" },
    ]);
    expect(rewriteLinksForTracking(urlFree, "https://link-adin.vercel.app", "d-1", ["https://blog.cloudflare.com/kv"])).toBe(urlFree);

    // Even if an older legacy post had tracked clicks, unmeasured URL-free posts are NOT counted as 0-score measured posts.
    const posts = [
      { id: "p-new-unmeasured", draft_id: "d-new", pillar_id: "pil-1", format: "technical_insight" as const, content: urlFree, published_at: "2026-12-01T09:00:00Z" },
      { id: "p-measured-strong", draft_id: "d-strong", pillar_id: "pil-1", format: "commentary" as const, content: "Strong measured post body.", published_at: "2026-12-02T09:00:00Z" },
      { id: "p-measured-weak", draft_id: "d-weak", pillar_id: "pil-1", format: "research_breakdown" as const, content: "Weak measured post body.", published_at: "2026-12-03T09:00:00Z" },
    ];
    const metrics = new Map<string, PostMetrics>([
      ["p-measured-strong", { id: "m1", published_post_id: "p-measured-strong", impressions: 2400, members_reached: null, reactions: 65, comments: 14, reposts: 9, profile_views: null, data_source: "manual", notes: null, captured_at: "2026-12-05T00:00:00Z" }],
      ["p-measured-weak", { id: "m2", published_post_id: "p-measured-weak", impressions: 900, members_reached: null, reactions: 8, comments: 0, reposts: 0, profile_views: null, data_source: "manual", notes: null, captured_at: "2026-12-05T00:00:00Z" }],
    ]);
    const clicks = new Map([["d-weak", { total_clicks: 3, unique_clicks: 2, visitors: ["v1", "v2"], last_clicked_at: null }]]);
    const measured = buildMeasuredPosts(posts, metrics, clicks, new Map([["pil-1", "Systems"]]));

    expect(measured.map((m) => m.id)).toEqual(["p-measured-strong", "p-measured-weak"]);
    expect(measured[0].signalKind).toBe("post_metrics");

    const baseStyle = { ...DEFAULT_STYLE, user_id: "u", personal_context: "", learned_rules: [], suggested_avoid_phrases: [], version: 2 } as StyleProfile;
    const patchWithZeroMeasured = buildStyleLearningPatch({
      style: baseStyle,
      suggestions: [],
      rules: [{ rule: "Lead with concrete mechanism", evidence_count: 2, created_at: "", active: true }],
      measuredPostCount: 0,
      llmEvolution: {
        rules: [{ rule: "Lead with concrete mechanism", evidence_count: 2 }],
        voice_refinement: "Rewritten voice from thin air that should be ignored completely.",
        recommended_max_length: 1150,
        preferred_formats: ["commentary"],
        what_is_working_summary: "Edits only",
      },
    });
    expect(patchWithZeroMeasured.voice_description).toBeUndefined();
    expect(patchWithZeroMeasured.max_length).toBeUndefined();
    expect(patchWithZeroMeasured.preferred_formats).toBeUndefined();
    expect(patchWithZeroMeasured.learned_rules).toHaveLength(1);
  });

  it("computes edit diffs that capture removed phrases and question endings", () => {
    const gen = "This is a game changer for inference. The method is simple.\n\nWhat do you think?\n\nSource: https://a.example";
    const app = "The method is simple, and that is the point.\n\nSource: https://a.example";
    const d = computeEditDiff(gen, app);
    expect(d.changed).toBe(true);
    expect(d.removed_question_ending).toBe(true);
    expect(d.removed_phrases.join(" ")).toMatch(/game changer/);
    expect(computeEditDiff(gen, gen).changed).toBe(false);
  });

  it("suggests avoid-phrases only when removed repeatedly", () => {
    const s = aggregateRemovedPhrases([{ removed_phrases: ["deep dive into", "honestly speaking"] }, { removed_phrases: ["honestly speaking"] }, { removed_phrases: ["Honestly speaking"] }], ["deep dive into"]);
    expect(s).toEqual([{ phrase: "honestly speaking", count: 3 }]);
  });
});

describe("hashtags & mentions", () => {
  it("keeps 4–6 well-formed unique hashtags and tops up from pillar defaults", () => {
    expect(
      sanitizeHashtags(
        [{ tag: "#LLM", reason: "core" }, { tag: "llm", reason: "dup" }, { tag: "Data Engineering!", reason: "" }, { tag: "#1bad", reason: "" }],
        ["MachineLearning", "AI", "TechNews", "Extra"],
      ).map((h) => h.tag),
    ).toEqual(["LLM", "DataEngineering", "MachineLearning", "AI"]);
    expect(sanitizeHashtags([], ["A1", "B2", "C3", "D4", "E5"]).length).toBe(4);
    expect(sanitizeHashtags(["a1", "b2", "c3", "d4", "e5", "f6", "g7"].map((t) => ({ tag: t, reason: "r" }))).length).toBe(6);
    expect(sanitizeHashtags([], ["A1", "B2", "C3"], 2, 4).length).toBe(2);
  });

  const acct = (o: Partial<AccountRegistryEntry>): AccountRegistryEntry => ({ id: "a", user_id: "u", name: "ISRO", entity_type: "organization", aliases: ["Indian Space Research Organisation"], linkedin_url: "https://www.linkedin.com/company/isro", entity_urn: null, urn_verified: false, urn_verification_note: null, topics: ["space"], reason: "Agency", active: true, ...o });

  it("suggests only accounts that genuinely appear in the source material", () => {
    const accounts = [acct({ id: "isro" }), acct({ id: "nasa", name: "NASA", aliases: [] })];
    const c = findMentionCandidates(accounts, "The Indian Space Research Organisation announced a test.");
    expect(c.map((x) => x.account.id)).toEqual(["isro"]);
  });

  it("marks only verified-URN accounts as linkable and ignores unknown refs", () => {
    const refMap = new Map([
      ["A1", { account: acct({ id: "isro", entity_urn: "urn:li:organization:1", urn_verified: true }), evidence: "found" }],
      ["A2", { account: acct({ id: "nasa", name: "NASA", aliases: [] }), evidence: "found" }],
    ]);
    const v = validateMentions([{ ref: "A1", reason: "central" }, { ref: "A2", reason: "x" }, { ref: "A9", reason: "invented" }], refMap, "ISRO tested the engine.");
    expect(v.map((m) => [m.accountId, m.linkable])).toEqual([["isro", true], ["nasa", false]]);
  });
});

describe("crypto & JSON helpers", () => {
  it("round-trips encrypted tokens and detects tampering", () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    const c = encryptSecret("secret-token", key);
    expect(c).not.toContain("secret-token");
    expect(decryptSecret(c, key)).toBe("secret-token");
    const tampered = c.slice(0, -2) + (c.endsWith("A") ? "B" : "A") + c.slice(-1);
    expect(() => decryptSecret(tampered, key)).toThrow();
    expect(() => encryptSecret("x", Buffer.alloc(16).toString("base64"))).toThrow();
  });

  it("content hash ignores trailing whitespace and CRLF differences only", () => {
    expect(contentHash("a  \r\nb\n")).toBe(contentHash("a\nb"));
    expect(contentHash("a\nb")).not.toBe(contentHash("a\nc"));
  });

  it("extracts JSON from fenced or chatty model output", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! Here it is: {"a":{"b":"}"}} trailing')).toEqual({ a: { b: "}" } });
    expect(() => extractJson("no json here")).toThrow();
  });
});
