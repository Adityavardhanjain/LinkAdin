import { describe, expect, it } from "vitest";
import { arxivId, canonicalizeUrl, detectDuplicate, findSimilarPublished, nonRepetitionScore, type HistoryItem } from "@/server/services/dedup";
import { titleSimilarity } from "@/lib/text";

describe("canonicalizeUrl", () => {
  it("strips tracking params, fragments, www, trailing slashes and normalises scheme", () => {
    expect(canonicalizeUrl("http://www.Example.com/blog/post/?utm_source=x&utm_medium=y&id=3#section")).toBe("https://example.com/blog/post?id=3");
    expect(canonicalizeUrl("https://example.com/a/b/")).toBe("https://example.com/a/b");
    expect(canonicalizeUrl("https://example.com/?b=2&a=1")).toBe(canonicalizeUrl("https://example.com/?a=1&b=2"));
  });

  it("maps every arXiv URL variant of a paper to the same abs URL", () => {
    const variants = [
      "https://arxiv.org/abs/2411.01234v2",
      "http://arxiv.org/pdf/2411.01234v1",
      "https://arxiv.org/html/2411.01234",
      "https://www.arxiv.org/abs/2411.01234",
    ];
    const canon = new Set(variants.map(canonicalizeUrl));
    expect(canon.size).toBe(1);
    expect([...canon][0]).toBe("https://arxiv.org/abs/2411.01234");
    expect(arxivId("https://arxiv.org/abs/hep-th/9901001v3")).toBe("hep-th/9901001");
  });

  it("keeps meaningful query parameters", () => {
    expect(canonicalizeUrl("https://news.ycombinator.com/item?id=123")).toBe("https://news.ycombinator.com/item?id=123");
  });
});

describe("titleSimilarity", () => {
  it("is high for rephrased headlines of the same story and low for unrelated ones", () => {
    const a = "Google DeepMind releases new open-weight reasoning model";
    const b = "DeepMind releases an open-weight reasoning model";
    const c = "NASA's Europa Clipper completes Mars gravity assist";
    expect(titleSimilarity(a, b)).toBeGreaterThan(0.72);
    expect(titleSimilarity(a, c)).toBeLessThan(0.2);
  });
});

describe("detectDuplicate", () => {
  const history: HistoryItem[] = [
    { id: "t1", title: "Speculative decoding speeds up LLM inference by 3x", canonical_url: "https://example.com/spec-decoding", kind: "topic" },
    { id: "t2", title: "A new paper on retrieval", canonical_url: "https://arxiv.org/abs/2411.00001", kind: "topic" },
    {
      id: "p1",
      title: "Why vector databases are not enough for RAG",
      text: "Retrieval augmented generation pipelines fail in production for reasons that have little to do with the vector database and everything to do with chunking strategy, evaluation, and the lack of a feedback loop between retrieval quality and answer quality.",
      kind: "published_post",
    },
  ];

  it("detects the same canonical URL", () => {
    const r = detectDuplicate({ title: "Anything", url: "https://www.example.com/spec-decoding/?utm_campaign=z" }, history);
    expect(r.isDuplicate).toBe(true);
    expect(r.duplicateOf?.id).toBe("t1");
    expect(r.reason).toMatch(/canonical/i);
  });

  it("detects the same arXiv paper through a different URL form", () => {
    const r = detectDuplicate({ title: "Different title", url: "https://arxiv.org/pdf/2411.00001v3" }, history);
    expect(r.isDuplicate).toBe(true);
    expect(r.duplicateOf?.id).toBe("t2");
  });

  it("detects near-identical titles from another source", () => {
    const r = detectDuplicate({ title: "Speculative decoding speeds up LLM inference 3x", url: "https://other.com/x" }, history);
    expect(r.isDuplicate).toBe(true);
    expect(r.duplicateOf?.id).toBe("t1");
  });

  it("detects content that repeats a published post", () => {
    const r = detectDuplicate(
      {
        title: "RAG in production",
        url: "https://blog.example/rag",
        summary:
          "Retrieval augmented generation pipelines fail in production for reasons that have little to do with the vector database and everything to do with chunking strategy, evaluation, and the lack of a feedback loop.",
      },
      history,
    );
    expect(r.isDuplicate).toBe(true);
    expect(r.duplicateOf?.kind).toBe("published_post");
  });

  it("does not flag genuinely different topics, but reports similarity for repetition scoring", () => {
    const r = detectDuplicate({ title: "ISRO's Gaganyaan crew module passes parachute test", url: "https://isro.example/g" }, history);
    expect(r.isDuplicate).toBe(false);
    expect(r.maxSimilarity).toBeLessThan(0.3);
  });

  it("ignores the candidate itself when re-scoring an existing topic", () => {
    const r = detectDuplicate({ id: "t1", title: "Speculative decoding speeds up LLM inference by 3x", url: "https://example.com/other" }, history);
    expect(r.duplicateOf?.id).not.toBe("t1");
  });
});

describe("nonRepetitionScore", () => {
  it("is 100 for unrelated topics and falls towards 0 for near-duplicates", () => {
    expect(nonRepetitionScore(0)).toBe(100);
    expect(nonRepetitionScore(0.15)).toBe(100);
    expect(nonRepetitionScore(0.5)).toBeLessThan(100);
    expect(nonRepetitionScore(0.5)).toBeGreaterThan(nonRepetitionScore(0.7));
    expect(nonRepetitionScore(0.8)).toBe(0);
    expect(nonRepetitionScore(1)).toBe(0);
  });
});

describe("findSimilarPublished", () => {
  it("flags a draft that closely matches a published post", () => {
    const post = "Quantization is often described as a free lunch for inference, but the accuracy cost shows up unevenly across tasks, especially long-context reasoning where small errors compound over many tokens.";
    const draft = post.replace("often described", "frequently described");
    expect(findSimilarPublished(draft, [{ id: "p", content: post }])?.id).toBe("p");
    expect(findSimilarPublished("Completely different discussion of consensus protocols in geo-distributed databases and their latency costs.", [{ id: "p", content: post }])).toBeNull();
  });
});
