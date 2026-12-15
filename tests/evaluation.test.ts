import { describe, expect, it } from "vitest";
import { aggregateEvaluation, llmEvaluationSchema, type LlmEvaluation } from "@/server/services/verification/evaluate";
import { blockingFindings, runRuleChecks, type RuleContext } from "@/server/services/verification/rules";
import { DEFAULT_STYLE } from "@/server/defaults";

const ctx: RuleContext = {
  style: { avoid_phrases: DEFAULT_STYLE.avoid_phrases, emoji_policy: "none_or_one", max_length: DEFAULT_STYLE.max_length },
  allowedUrls: ["https://arxiv.org/abs/2411.01234", "https://example.org/blog/post"],
  authorContext: "",
};

const GOOD_POST = `A 2-bit quantized model that loses less than a point on long-context retrieval is a stronger result than it first sounds.

The authors report keeping per-channel scales in higher precision to protect retrieval accuracy. Notably, almost all degradation shows up in arithmetic reasoning, not retrieval.

That asymmetry suggests single-number accuracy drops hide the real trade-off. Retrieval workloads may pay little cost, while maths tutoring will likely suffer. It is also a preprint with self-reported benchmarks.

The question worth watching is whether the same asymmetry holds once someone reproduces it on independent long-context suites.

Source: https://arxiv.org/abs/2411.01234`;

describe("runRuleChecks", () => {
  it("passes a clean, well-formed post with no blocking findings", () => {
    const f = runRuleChecks(GOOD_POST, ctx);
    expect(blockingFindings(f)).toEqual([]);
    expect(f.filter((x) => x.severity === "warn")).toEqual([]);
  });

  it("flags avoided phrases, generic openers, spelled-out percentages and generic closing questions, while allowing specific debate questions", () => {
    const post = `GitHub just flipped the script and cut costs by sixty-six percent.\n\n${GOOD_POST.split("\n\n").slice(1, 3).join("\n\n")}\n\nWhat do you think?`;
    const rules = runRuleChecks(post, ctx).map((f) => f.rule);
    expect(rules).toContain("avoid_phrase");
    expect(rules).toContain("generic_opening");
    expect(rules).toContain("spelled_percent");
    expect(rules).toContain("generic_closing");

    const specificCloser = `${GOOD_POST.split("\n\n").slice(0, 3).join("\n\n")}\n\nWould you trade 1.2% arithmetic accuracy for a 4x KV-cache memory cut on your production retrieval cluster?`;
    expect(runRuleChecks(specificCloser, ctx).map((f) => f.rule)).not.toContain("generic_closing");
  });

  it("warns on dense paragraphs (> 280 chars) and impersonal macro closing questions, capping style_match", () => {
    const wall = `${"Short sentence explaining a mechanism. ".repeat(8)}\n\nSecond short paragraph.`;
    const wallFindings = runRuleChecks(wall, ctx);
    expect(wallFindings.find((f) => f.rule === "dense_paragraph")?.severity).toBe("warn");

    const agg = aggregateEvaluation({
      llm: llm({ scores: { factual_support: 95, interpretation: 90, value_add: 90, style_match: 98, originality: 90, clarity: 90 } }),
      rules: wallFindings.filter((f) => f.rule === "dense_paragraph"),
      threshold: 80,
      similarPublished: null,
    });
    expect(agg.breakdown.style_match).toBeLessThanOrEqual(92);

    const macroCloser = `${GOOD_POST.split("\n\n").slice(0, 3).join("\n\n")}\n\nAre we moving toward a world where quantization replaces precision entirely?`;
    expect(runRuleChecks(macroCloser, ctx).map((f) => f.rule)).toContain("generic_closing");

    const surveyCloser = `${GOOD_POST.split("\n\n").slice(0, 3).join("\n\n")}\n\nHow are you structuring deployment rollouts for your cluster?`;
    expect(runRuleChecks(surveyCloser, ctx).map((f) => f.rule)).toContain("generic_closing");

    const personalCloser = `${GOOD_POST.split("\n\n").slice(0, 3).join("\n\n")}\n\nWould you actually ship 2-bit weights on user-facing chat, or keep it strictly for batch jobs?`;
    const cleanRules = runRuleChecks(personalCloser, ctx).map((f) => f.rule);
    expect(cleanRules).not.toContain("generic_closing");
    expect(cleanRules).not.toContain("dense_paragraph");
  });

  it("blocks fabricated first-person experience (built/tested/measured/deployed/worked on) when no personal context exists", () => {
    const blockedCases = [
      "I tested this last week and the authors report",
      "I built a similar quantizer and the authors report",
      "We measured the same drop in production and the authors report",
      "I deployed 2-bit weights last quarter and the authors report",
      "I worked on per-channel quantization and the authors report",
      "I tried this on a retrieval cluster and the authors report",
    ];
    for (const replacement of blockedCases) {
      const post = GOOD_POST.replace("The authors report", replacement);
      const f = runRuleChecks(post, ctx).find((x) => x.rule === "personal_claim");
      expect(f?.severity, `expected block for: ${replacement}`).toBe("block");
    }
  });

  it("only warns about first-person claims when the author supplied personal context", () => {
    const post = GOOD_POST.replace("The authors report", "In my experience the authors report");
    const f = runRuleChecks(post, { ...ctx, authorContext: "I run inference infrastructure for a small startup." }).find((x) => x.rule === "personal_claim");
    expect(f?.severity).toBe("warn");
  });

  it("allows first-person opinion and reaction phrasing that are not experience claims", () => {
    const allowedOpinions = [
      "I think this asymmetry suggests",
      "I'd argue this asymmetry suggests",
      "What I find interesting is that this asymmetry suggests",
      "I find that framing misleading because this asymmetry suggests",
      "I suspect this asymmetry suggests",
      "My take is that this asymmetry suggests",
    ];
    for (const replacement of allowedOpinions) {
      const post = GOOD_POST.replace("That asymmetry suggests", replacement);
      expect(runRuleChecks(post, ctx).find((x) => x.rule === "personal_claim"), `expected allowed for: ${replacement}`).toBeUndefined();
    }
  });

  it("blocks URLs that are not dossier sources (no fabricated citations)", () => {
    const post = GOOD_POST.replace("Source: https://arxiv.org/abs/2411.01234", "Source: https://arxiv.org/abs/9999.99999");
    const f = runRuleChecks(post, ctx).find((x) => x.rule === "unknown_url");
    expect(f?.severity).toBe("block");
    // Same paper via a different URL form is fine
    const ok = GOOD_POST.replace("https://arxiv.org/abs/2411.01234", "https://arxiv.org/pdf/2411.01234v2");
    expect(runRuleChecks(ok, ctx).find((x) => x.rule === "unknown_url")).toBeUndefined();
  });

  it("blocks secrets, emails and confidentiality language", () => {
    const withKey = GOOD_POST.replace("It is also a preprint", "Use key sk-abcdefghijklmnopqrstuvwx to try it. It is also a preprint");
    const withEmail = GOOD_POST.replace("It is also a preprint", "Email jane.doe@corp.com for access. It is also a preprint");
    const withNda = GOOD_POST.replace("It is also a preprint", "This is still under NDA at my employer. It is also a preprint");
    for (const p of [withKey, withEmail, withNda]) {
      expect(runRuleChecks(p, ctx).some((f) => f.rule === "sensitive_info" && f.severity === "block")).toBe(true);
    }
  });

  it("blocks posts over LinkedIn's 3,000 character limit and warns outside the target band", () => {
    const long = GOOD_POST + "\n\n" + "More analysis. ".repeat(250);
    expect(runRuleChecks(long, ctx).find((f) => f.rule === "length_limit")?.severity).toBe("block");
    const overStyle = "A ".repeat(760) + "\n\nSource: https://arxiv.org/abs/2411.01234";
    expect(runRuleChecks(overStyle, ctx).find((f) => f.rule === "length_style")?.severity).toBe("warn");
    const tooShort = "Short take on quantization trade-offs.\n\nSource: https://arxiv.org/abs/2411.01234";
    expect(runRuleChecks(tooShort, ctx).find((f) => f.rule === "too_short")?.severity).toBe("warn");
  });

  it("warns on emoji overuse, bullet-heavy formatting, markdown and plain-text @mentions", () => {
    const post = `${GOOD_POST.split("\n\n")[0]} 🚀🔥\n\n- 1\n- 2\n- 3\n- 4\n- 5\n- 6\n- 7\n- 8\n\n**Bold** claim and thanks to @OpenAI\n\n${GOOD_POST.split("\n\n").slice(1).join("\n\n")}`;
    const rules = runRuleChecks(post, ctx).map((f) => f.rule);
    expect(rules).toEqual(expect.arrayContaining(["emoji", "bullets", "markdown", "plain_mention"]));
  });

  it("warns on structural sameness when a draft repeats the shape of 3+ of the last 8 published posts", () => {
    const formulaPost = (topicWord: string) =>
      `${topicWord} pipelines usually stall on coordination overhead.\n\nA new storage layout cuts that overhead without extra memory.\n\nThe core mechanism separates metadata scans from payload reads so workers do not contend on a single lock.\n\n1. Metadata stays pinned in a compact ring buffer.\n\n2. Workers batch reads across sequential blocks.\n\n3. Tail latency drops under bursty writes.\n\nWould you trade slower cold-start recovery for steadier write latency in your storage tier?`;

    const recentPosts = [formulaPost("Queue"), formulaPost("Cache"), formulaPost("Index"), GOOD_POST];
    const repetitiveDraft = `${formulaPost("Wal")}\n\nSource: Research Blog`;
    const variedDraft = `I think the most underrated part of this storage design is what it refuses to optimize. Instead of tuning every read path, the authors accept slower cold recovery so steady-state writes stay predictable under burst load.\n\nThat trade-off makes sense for log-heavy services where recovery happens once a week and write contention happens every second. The benchmark covers synthetic bursts only, so multi-tenant disks remain an open question.`;

    const sameFindings = runRuleChecks(repetitiveDraft, { ...ctx, recentPosts });
    expect(sameFindings.find((f) => f.rule === "structural_sameness")?.severity).toBe("warn");

    const variedFindings = runRuleChecks(variedDraft, { ...ctx, recentPosts });
    expect(variedFindings.find((f) => f.rule === "structural_sameness")).toBeUndefined();

    // Also confirm structural_sameness caps style_match in aggregateEvaluation
    const capped = aggregateEvaluation({
      llm: llm({ scores: { factual_support: 95, interpretation: 90, value_add: 90, style_match: 98, originality: 90, clarity: 90 } }),
      rules: sameFindings.filter((f) => f.rule === "structural_sameness"),
      threshold: 80,
      similarPublished: null,
    });
    expect(capped.breakdown.style_match).toBeLessThanOrEqual(92);
  });
});

function llm(overrides: Partial<LlmEvaluation> = {}): LlmEvaluation {
  return llmEvaluationSchema.parse({
    claim_checks: [
      { claim: "2-bit model loses less than a point on long-context retrieval", verdict: "supported", source_id: "S1", note: "" },
      { claim: "Degradation concentrates in arithmetic reasoning", verdict: "supported", source_id: "S1", note: "" },
      { claim: "Aggressive quantization may be close to free for retrieval workloads", verdict: "opinion", source_id: null, note: "" },
    ],
    scores: { factual_support: 92, interpretation: 88, value_add: 86, style_match: 85, originality: 80, clarity: 88 },
    fabricated_experience: { present: false, excerpts: [] },
    sensitive_information: { present: false, excerpts: [] },
    is_mere_summary: false,
    issues: [],
    suggested_fixes: [],
    ...overrides,
  });
}

describe("aggregateEvaluation", () => {
  it("passes a well-supported, original draft", () => {
    const r = aggregateEvaluation({ llm: llm(), rules: [], threshold: 80, similarPublished: null });
    expect(r.passed).toBe(true);
    expect(r.overall).toBeGreaterThanOrEqual(80);
    expect(r.gateFailures).toEqual([]);
  });

  it("fails on any unsupported or contradicted claim, regardless of other scores", () => {
    const r = aggregateEvaluation({
      llm: llm({
        claim_checks: [
          { claim: "Supported claim", verdict: "supported", source_id: "S1", note: "" },
          { claim: "The model beats GPT-5 on every benchmark", verdict: "unsupported", source_id: null, note: "Not in sources" },
        ],
        scores: { factual_support: 99, interpretation: 99, value_add: 99, style_match: 99, originality: 99, clarity: 99 },
      }),
      rules: [],
      threshold: 80,
      similarPublished: null,
    });
    expect(r.passed).toBe(false);
    expect(r.gateFailures).toContain("unsupported_claims");
    // Factual support is capped by the share of supported claims
    expect(r.breakdown.factual_support).toBeLessThanOrEqual(50);
  });

  it("fails on fabricated experience or sensitive information", () => {
    expect(aggregateEvaluation({ llm: llm({ fabricated_experience: { present: true, excerpts: ["I benchmarked this"] } }), rules: [], threshold: 80, similarPublished: null }).gateFailures).toContain("fabricated_experience");
    expect(aggregateEvaluation({ llm: llm({ sensitive_information: { present: true, excerpts: ["internal roadmap"] } }), rules: [], threshold: 80, similarPublished: null }).gateFailures).toContain("sensitive_information");
  });

  it("honours deterministic blocking rules even if the LLM misses them", () => {
    const r = aggregateEvaluation({ llm: llm(), rules: [{ rule: "personal_claim", severity: "block", message: "fabricated" }, { rule: "unknown_url", severity: "block", message: "url" }], threshold: 80, similarPublished: null });
    expect(r.gateFailures).toEqual(expect.arrayContaining(["fabricated_experience", "rule_block"]));
    expect(r.passed).toBe(false);
  });

  it("fails drafts that merely summarise or repeat a published post", () => {
    expect(aggregateEvaluation({ llm: llm({ is_mere_summary: true }), rules: [], threshold: 80, similarPublished: null }).gateFailures).toContain("mere_summary");
    expect(aggregateEvaluation({ llm: llm(), rules: [], threshold: 80, similarPublished: { id: "p1", similarity: 0.6 } }).gateFailures).toContain("duplicate_content");
  });

  it("caps the style score when deterministic style warnings are present", () => {
    const warns = ["avoid_phrase", "generic_opening", "generic_closing"].map((rule) => ({ rule, severity: "warn" as const, message: rule }));
    const r = aggregateEvaluation({ llm: llm(), rules: warns, threshold: 80, similarPublished: null });
    expect(r.breakdown.style_match).toBeLessThanOrEqual(76);
  });

  it("fails below the quality threshold even when every gate passes", () => {
    const r = aggregateEvaluation({
      llm: llm({ scores: { factual_support: 90, interpretation: 60, value_add: 55, style_match: 60, originality: 50, clarity: 60 } }),
      rules: [],
      threshold: 80,
      similarPublished: null,
    });
    expect(r.gateFailures).toEqual(["below_threshold"]);
  });
});
