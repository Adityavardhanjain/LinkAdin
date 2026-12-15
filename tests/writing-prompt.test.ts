import { describe, expect, it } from "vitest";
import type { StyleProfile } from "@/lib/types";
import { DEFAULT_STYLE } from "@/server/defaults";
import { buildWriterSystemPrompt } from "@/server/services/writing/prompts";

const defaultProfile: StyleProfile = {
  ...DEFAULT_STYLE,
  user_id: "test-user",
  personal_context: "",
  learned_rules: [],
  suggested_avoid_phrases: [],
  version: 1,
};

const OLD_FORMULA_MARKERS = [
  "VIRAL PRACTITIONER FORMULA",
  "SCROLL-STOPPER",
  "SAVEABLE BREAKDOWN",
  "POLARIZING PEER-DEBATE QUESTION",
  "NEVER USE THESE WORDS/PHRASES",
  "NEVER USE THESE AI-REPORTER",
  "OPTIMAL LENGTH FOR DWELL TIME",
];

const OLD_EXAMPLE_PHRASES = [
  "The catch in production:",
  "One caveat:",
  "One catch:",
  "What stands out in this architecture:",
  "The trade-off most teams miss:",
  "What caught my eye here",
  "The real question isn't",
  "Early benchmarks show",
  "Here is what is actually changing:",
  "Here's what's changing:",
  "The reality check?",
  "flipped the script",
  "shifts the definition of",
  "moves the goalpost",
  "sixty-six percent",
  "Thoughts?",
  "Agree?",
  "What do you think?",
  "Let me know in the comments",
  "In today's",
  "Have you ever wondered",
  "Let's talk about",
  "game-changer",
  "paradigm shift",
];

describe("buildWriterSystemPrompt", () => {
  const prompt = buildWriterSystemPrompt(defaultProfile);

  it("contains no VIRAL formula text or rigid section headers from the old template", () => {
    expect(prompt).not.toMatch(/\bviral\b/i);
    for (const marker of OLD_FORMULA_MARKERS) {
      expect(prompt.toLowerCase()).not.toContain(marker.toLowerCase());
    }
  });

  it("contains none of the copyable example phrases or avoid-list dumps from the old prompt", () => {
    for (const phrase of OLD_EXAMPLE_PHRASES) {
      expect(prompt.toLowerCase(), `prompt should not contain "${phrase}"`).not.toContain(phrase.toLowerCase());
    }
  });

  it("requests elaborative plain-text output in the 750-1100 character band while preserving safety rules and allowing opinion", () => {
    expect(DEFAULT_STYLE.max_length).toBe(1100);
    expect(prompt).toContain("750–1100 characters");
    expect(prompt).toContain("[VERIFIED]");
    expect(prompt).toMatch(/first-person opinion/i);
    expect(prompt).toMatch(/FABRICATED EXPERIENCE FORBIDDEN/);
    expect(prompt).toMatch(/NO URLS OR HASHTAGS IN BODY/);
    expect(prompt).toContain("Return ONLY the plain-text post body");
    expect(prompt).not.toContain("visual_card");
  });
});
