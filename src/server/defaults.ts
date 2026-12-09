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
    "Sharp, builder-minded technical analyst. Explains real-world engineering bottlenecks, cost/latency shifts, and product architecture in clear, punchy language using hard digits (66%, 3x, $500M). " +
    "Never sounds like a press release, academic abstract, or generic AI summary. Pairs concrete technical substance with an opinionated practitioner trade-off.",
  tone_traits: ["sharp", "builder-minded", "precise", "opinionated", "clear", "high-signal"],
  guidelines: [
    "Open with a 2-line scroll-stopper grounded in a real engineering bottleneck, cost/latency pain, or counter-intuitive verified metric using digits.",
    "Explain why the old approach hits a wall in plain English before unpacking the mechanism or shift.",
    "Include 3-4 crisp '1. / 2. / 3.' or '→' lines with verified digits or concrete architectural takeaways worth saving to a team Slack.",
    "Always write numbers and percentages as digits and symbols (66%, 3.4x, 420ms, $500M), never spelled-out words.",
    "Name one real production catch or trade-off without stiff academic peer-review jargon.",
    "End with one specific, debate-worthy engineering or product trade-off question (never generic 'Thoughts?' or 'What do you think?').",
    "Include zero external URLs in the post body; rely on clean native source attribution at the end.",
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
    "flipped the script", "here is what is actually changing", "here's what's changing",
    "the reality check", "shifts the definition", "moves the goalpost", "is no longer just",
    "a recent preprint", "a recent study", "a new preprint",
  ],
  avoid_patterns: [
    "Rhetorical-question openers ('Have you ever wondered...?')",
    "'Imagine a world where...' or 'Picture this' openings",
    "News-summary openers ('Company X just released Y', 'A recent study shows')",
    "AI transition crutches ('Here is what is actually changing:', 'The reality check?', 'X is no longer Y. It is Z.')",
    "Spelled-out numbers or percentages ('sixty-six percent', '65 percent')",
    "Announcing that something 'changes everything'",
    "Emoji bullets and emoji section headers",
  ],
  preferred_formats: ["technical_insight", "commentary", "research_breakdown"] as PostFormat[],
  max_length: 1350,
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
  { name: "Ars Technica — Tech Lab", connector: "rss", config: { url: "https://feeds.arstechnica.com/arstechnica/technology-lab" }, pillar: "engineering", credibility: "reputable", max_items_per_run: 12 },
  { name: "GitHub Blog", connector: "rss", config: { url: "https://github.blog/feed/" }, pillar: "engineering", credibility: "primary", max_items_per_run: 10 },
  // Disabled by default in v2.0: raw arXiv preprints skew hyper-academic and underperform on LinkedIn compared to real-world engineering & major lab releases.
  { name: "arXiv — AI, ML, NLP", connector: "arxiv", config: { query: "cat:cs.LG OR cat:cs.AI OR cat:cs.CL", maxResults: 8 }, pillar: "ai-ml", credibility: "primary", max_items_per_run: 5, enabled: false },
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
  { name: "The Pragmatic Engineer", connector: "rss", config: { url: "https://blog.pragmaticengineer.com/rss/" }, pillar: "engineering", credibility: "reputable", enabled: true },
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
