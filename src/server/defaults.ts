import type { Credibility, PostFormat, ScoringWeights } from "@/lib/types";

/**
 * Initial content profile. Everything here is seeded once per user and is fully
 * editable from the dashboard afterwards — nothing below is hardcoded at runtime.
 */

export const DEFAULT_WEIGHTS: ScoringWeights = {
  novelty: 0.2,
  research_quality: 0.25,
  relevance: 0.2,
  technical_depth: 0.15,
  discussion_potential: 0.1,
  non_repetition: 0.1,
};

export interface PillarSeed {
  slug: string;
  name: string;
  description: string;
  keywords: string[];
  default_hashtags: string[];
  priority: number;
  target_share: number;
}

export const DEFAULT_PILLARS: PillarSeed[] = [
  {
    slug: "ai-ml",
    name: "AI and Machine Learning",
    description: "LLMs, agentic AI, RAG, model evaluation, neural networks, inference optimisation, multimodal AI and emerging research.",
    keywords: [
      "llm", "large language model", "language model", "transformer", "agentic", "agent", "rag",
      "retrieval-augmented", "retrieval augmented", "evaluation", "benchmark", "neural network", "inference",
      "quantization", "distillation", "fine-tuning", "fine tuning", "multimodal", "vision-language", "diffusion",
      "reinforcement learning", "rlhf", "alignment", "interpretability", "mixture of experts", "embedding",
      "attention", "reasoning", "tokenizer", "speculative decoding", "kv cache", "machine learning", "deep learning",
    ],
    default_hashtags: ["MachineLearning", "LLM", "AIResearch", "ArtificialIntelligence"],
    priority: 100,
    target_share: 0.35,
  },
  {
    slug: "cs-data",
    name: "Computer Science and Data",
    description: "Distributed systems, databases, algorithms, data engineering, analytics, statistical methods and systems architecture.",
    keywords: [
      "distributed system", "consensus", "raft", "paxos", "database", "query optimizer", "storage engine",
      "postgres", "postgresql", "sqlite", "duckdb", "olap", "oltp", "index", "algorithm", "data structure",
      "complexity", "data engineering", "pipeline", "stream processing", "kafka", "spark", "analytics",
      "statistics", "statistical", "bayesian", "causal inference", "systems architecture", "latency",
      "throughput", "replication", "sharding", "consistency", "compiler", "operating system", "networking",
    ],
    default_hashtags: ["DistributedSystems", "Databases", "DataEngineering", "ComputerScience"],
    priority: 90,
    target_share: 0.3,
  },
  {
    slug: "engineering",
    name: "Engineering and Building",
    description: "Personal projects, open-source discoveries, software architecture, technical experiments and engineering lessons.",
    keywords: [
      "open source", "open-source", "release", "architecture", "refactor", "performance", "benchmarking",
      "rust", "python", "typescript", "golang", "kernel", "debugging", "observability", "postmortem",
      "incident", "engineering", "tooling", "developer", "api design", "testing",
    ],
    default_hashtags: ["SoftwareEngineering", "OpenSource", "SystemDesign"],
    priority: 70,
    target_share: 0.15,
  },
  {
    slug: "space",
    name: "Space Technology",
    description: "ISRO, NASA, ESA, aerospace engineering, spacecraft, propulsion, robotics, SLAM and computer vision.",
    keywords: [
      "isro", "nasa", "esa", "spacecraft", "satellite", "launch", "rocket", "propulsion", "orbit", "lunar",
      "mars", "rover", "chandrayaan", "gaganyaan", "aditya-l1", "artemis", "telescope", "aerospace",
      "robotics", "slam", "computer vision", "localization", "planetary",
    ],
    default_hashtags: ["SpaceTech", "Aerospace", "ISRO", "NASA"],
    priority: 55,
    target_share: 0.12,
  },
  {
    slug: "science",
    name: "Scientific Exploration",
    description: "Physics, mathematics, scientific discoveries and interesting interdisciplinary connections.",
    keywords: [
      "physics", "quantum", "mathematics", "theorem", "proof", "conjecture", "cosmology", "particle",
      "thermodynamics", "biology", "neuroscience", "materials", "discovery", "experiment",
    ],
    default_hashtags: ["Science", "Physics", "Mathematics"],
    priority: 40,
    target_share: 0.08,
  },
];

export const DEFAULT_STYLE = {
  voice_description:
    "Intellectually curious and analytical. Technical but accessible: explains mechanisms rather than listing buzzwords. " +
    "Evidence-driven and nuanced; offers an independent interpretation instead of a summary. Natural, articulate prose " +
    "with occasional, understated wit where it fits. Reasoning is visible: claim, evidence, implication.",
  tone_traits: ["curious", "analytical", "precise", "nuanced", "understated wit", "accessible"],
  guidelines: [
    "Open with a specific, concrete observation or tension from the material — not a generic hook.",
    "Give enough context that a smart non-specialist can follow, then go one level deeper than a summary.",
    "Separate what the source shows from your interpretation, and say how confident the evidence allows us to be.",
    "Name at least one limitation, caveat or open question when the evidence warrants it.",
    "Prefer short paragraphs of flowing prose over bullet points. Use a list only when structure genuinely helps.",
    "End with a conclusion that adds something — an implication, a prediction with reasoning, or a sharp question specific to the topic. Never a generic 'What do you think?'.",
    "Put source links at the end, plainly labelled.",
  ],
  avoid_phrases: [
    "game-changer", "game changer", "revolutionize", "revolutionise", "revolutionary", "unlock", "unleash",
    "delve", "deep dive", "dive deep", "in today's fast-paced world", "in today's rapidly evolving",
    "the future is here", "let that sink in", "i'm excited to share", "i'm thrilled", "thrilled to announce",
    "humbled", "synergy", "paradigm shift", "cutting-edge", "groundbreaking", "transformative",
    "navigate the complexities", "here's the thing", "buckle up", "mind-blowing", "mind blowing",
    "agree?", "thoughts?", "what do you think?", "let's connect", "follow for more", "repost if",
    "hot take", "unpopular opinion", "tapestry", "a testament to", "a new era", "harness the power",
    "ever-evolving", "seamlessly", "elevate", "supercharge", "it's not just", "stay tuned",
  ],
  avoid_patterns: [
    "Rhetorical-question openers ('Have you ever wondered...?')",
    "'Imagine a world where...' or 'Picture this' openings",
    "Single-sentence paragraphs stacked for drama",
    "Ending every post with a question to the audience",
    "Announcing that something 'changes everything'",
    "Manufactured contrarianism or controversy",
    "Emoji bullets and emoji section headers",
  ],
  preferred_formats: ["technical_insight", "research_breakdown", "commentary"] as PostFormat[],
  max_length: 1800,
  emoji_policy: "none_or_one" as const,
};

export interface SourceSeed {
  name: string;
  connector: string;
  config: Record<string, unknown>;
  pillar: string | null;
  credibility: Credibility;
  max_items_per_run?: number;
  enabled?: boolean;
}

/**
 * Seed sources. Every URL below was checked to resolve to a live feed/API at the
 * time of writing. Feeds change — the dashboard shows last_status/last_error per source.
 */
export const DEFAULT_SOURCES: SourceSeed[] = [
  // --- AI / ML research & high-signal industry news
  { name: "TechCrunch — AI", connector: "rss", config: { url: "https://techcrunch.com/category/artificial-intelligence/feed/" }, pillar: "ai-ml", credibility: "reputable", max_items_per_run: 15 },
  { name: "The Verge — AI", connector: "rss", config: { url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml" }, pillar: "ai-ml", credibility: "reputable", max_items_per_run: 15 },
  { name: "MIT Technology Review", connector: "rss", config: { url: "https://www.technologyreview.com/feed/" }, pillar: "ai-ml", credibility: "reputable", max_items_per_run: 15 },
  { name: "Ars Technica — AI", connector: "rss", config: { url: "https://arstechnica.com/ai/feed/" }, pillar: "ai-ml", credibility: "reputable", max_items_per_run: 12 },
  { name: "GitHub Blog", connector: "rss", config: { url: "https://github.blog/feed/" }, pillar: "engineering", credibility: "primary", max_items_per_run: 10 },
  { name: "arXiv — AI, ML, NLP", connector: "arxiv", config: { query: "cat:cs.LG OR cat:cs.AI OR cat:cs.CL", maxResults: 8 }, pillar: "ai-ml", credibility: "primary", max_items_per_run: 5 },
  { name: "Google Research Blog", connector: "rss", config: { url: "https://research.google/blog/rss/" }, pillar: "ai-ml", credibility: "primary" },
  { name: "Google DeepMind Blog", connector: "rss", config: { url: "https://deepmind.google/blog/rss.xml" }, pillar: "ai-ml", credibility: "primary" },
  { name: "OpenAI News", connector: "rss", config: { url: "https://openai.com/news/rss.xml" }, pillar: "ai-ml", credibility: "primary" },
  { name: "Hugging Face Blog", connector: "rss", config: { url: "https://huggingface.co/blog/feed.xml" }, pillar: "ai-ml", credibility: "primary" },
  { name: "Berkeley AI Research (BAIR)", connector: "rss", config: { url: "https://bair.berkeley.edu/blog/feed.xml" }, pillar: "ai-ml", credibility: "primary" },
  // Disabled by default: this feed currently returns 403 to non-browser user agents. We respect that rather than spoof a browser.
  { name: "Microsoft Research Blog", connector: "rss", config: { url: "https://www.microsoft.com/en-us/research/feed/" }, pillar: "ai-ml", credibility: "primary", enabled: false },
  { name: "Lil'Log (Lilian Weng)", connector: "rss", config: { url: "https://lilianweng.github.io/index.xml" }, pillar: "ai-ml", credibility: "reputable" },
  { name: "Simon Willison's Weblog", connector: "rss", config: { url: "https://simonwillison.net/atom/everything/" }, pillar: "ai-ml", credibility: "reputable", max_items_per_run: 10 },
  { name: "MIT News — Artificial Intelligence", connector: "rss", config: { url: "https://news.mit.edu/rss/topic/artificial-intelligence2" }, pillar: "ai-ml", credibility: "reputable" },
  { name: "vLLM releases", connector: "github_releases", config: { repo: "vllm-project/vllm" }, pillar: "ai-ml", credibility: "primary", max_items_per_run: 3 },
  { name: "llama.cpp releases", connector: "github_releases", config: { repo: "ggml-org/llama.cpp", minBodyLength: 400 }, pillar: "ai-ml", credibility: "primary", max_items_per_run: 3, enabled: false },
  { name: "PyTorch releases", connector: "github_releases", config: { repo: "pytorch/pytorch" }, pillar: "ai-ml", credibility: "primary", max_items_per_run: 3 },

  // --- CS / data / systems
  { name: "arXiv — Distributed Systems & Databases", connector: "arxiv", config: { query: "cat:cs.DC OR cat:cs.DB", maxResults: 10 }, pillar: "cs-data", credibility: "primary", max_items_per_run: 5, enabled: false },
  { name: "Metadata (Murat Demirbas)", connector: "rss", config: { url: "https://muratbuffalo.blogspot.com/feeds/posts/default" }, pillar: "cs-data", credibility: "reputable" },
  { name: "Databricks Blog", connector: "rss", config: { url: "https://www.databricks.com/feed" }, pillar: "cs-data", credibility: "primary" },
  { name: "DuckDB releases", connector: "github_releases", config: { repo: "duckdb/duckdb" }, pillar: "cs-data", credibility: "primary", max_items_per_run: 3 },

  // --- Engineering
  { name: "Netflix Tech Blog", connector: "rss", config: { url: "https://netflixtechblog.com/feed" }, pillar: "engineering", credibility: "primary" },
  { name: "Cloudflare Blog", connector: "rss", config: { url: "https://blog.cloudflare.com/rss/" }, pillar: "engineering", credibility: "primary" },
  { name: "Engineering at Meta", connector: "rss", config: { url: "https://engineering.fb.com/feed/" }, pillar: "engineering", credibility: "primary" },
  { name: "The Pragmatic Engineer", connector: "rss", config: { url: "https://blog.pragmaticengineer.com/rss/" }, pillar: "engineering", credibility: "reputable", enabled: false },
  { name: "Hacker News — high-signal stories", connector: "hacker_news", config: { minPoints: 250 }, pillar: null, credibility: "reputable", max_items_per_run: 20 },

  // --- Space
  { name: "NASA News Releases", connector: "rss", config: { url: "https://www.nasa.gov/news-release/feed/" }, pillar: "space", credibility: "primary" },
  { name: "ESA Top News", connector: "rss", config: { url: "https://www.esa.int/rssfeed/TopNews" }, pillar: "space", credibility: "primary" },
  { name: "SpaceNews", connector: "rss", config: { url: "https://spacenews.com/feed/" }, pillar: "space", credibility: "reputable" },
  { name: "arXiv — Robotics (SLAM & space)", connector: "arxiv", config: { query: "cat:cs.RO AND (abs:SLAM OR abs:spacecraft OR abs:rover OR abs:planetary)", maxResults: 10 }, pillar: "space", credibility: "primary", max_items_per_run: 5, enabled: false },

  // --- Science
  { name: "Quanta Magazine", connector: "rss", config: { url: "https://www.quantamagazine.org/feed/" }, pillar: "science", credibility: "reputable" },
  { name: "Nature — latest research", connector: "rss", config: { url: "https://www.nature.com/nature.rss" }, pillar: "science", credibility: "primary", max_items_per_run: 10 },
  { name: "Phys.org — Physics", connector: "rss", config: { url: "https://phys.org/rss-feed/physics-news/" }, pillar: "science", credibility: "reputable", max_items_per_run: 10, enabled: false },
];
