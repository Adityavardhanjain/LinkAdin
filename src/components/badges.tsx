import { Badge } from "@/components/ui";
import type { DraftStatus, TopicStatus } from "@/lib/types";

const TOPIC: Record<TopicStatus, { label: string; tone: "neutral" | "accent" | "good" | "warn" | "bad" }> = {
  new: { label: "New", tone: "neutral" },
  scored: { label: "Scored", tone: "neutral" },
  shortlisted: { label: "Shortlisted", tone: "accent" },
  researching: { label: "Researching…", tone: "accent" },
  dossier_ready: { label: "Eligible", tone: "good" },
  drafting: { label: "Drafting…", tone: "accent" },
  drafted: { label: "Drafted", tone: "good" },
  saved: { label: "Saved", tone: "accent" },
  rejected: { label: "Rejected", tone: "bad" },
  duplicate: { label: "Duplicate", tone: "neutral" },
  ineligible: { label: "Below bar", tone: "warn" },
  archived: { label: "Archived", tone: "neutral" },
};

const DRAFT: Record<DraftStatus, { label: string; tone: "neutral" | "accent" | "good" | "warn" | "bad" }> = {
  pending_review: { label: "Awaiting review", tone: "accent" },
  qa_failed: { label: "Held back by QA", tone: "warn" },
  approved: { label: "Approved", tone: "good" },
  scheduled: { label: "Scheduled", tone: "good" },
  publishing: { label: "Publishing…", tone: "accent" },
  published: { label: "Published", tone: "good" },
  rejected: { label: "Rejected", tone: "bad" },
  archived: { label: "Archived", tone: "neutral" },
  failed: { label: "Publish failed", tone: "bad" },
};

export function TopicStatusBadge({ status }: { status: TopicStatus }) {
  const s = TOPIC[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function DraftStatusBadge({ status }: { status: DraftStatus }) {
  const s = DRAFT[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function CredibilityBadge({ credibility }: { credibility: string }) {
  const tone = credibility === "primary" ? "good" : credibility === "reputable" ? "accent" : "neutral";
  const title =
    credibility === "primary" ? "Originator of the work (lab, agency, paper, repo)" : credibility === "reputable" ? "Established publication or expert" : "Aggregator/forum — discovery only";
  return (
    <Badge tone={tone} title={title}>
      {credibility}
    </Badge>
  );
}

export function DataSourceBadge({ source, notes }: { source: "linkedin_api" | "manual" | null; notes?: string | null }) {
  if (source === "linkedin_api") return <Badge tone="good" title="Retrieved from the LinkedIn API">API</Badge>;
  if (source === "manual" && notes?.includes("auto_public_meta")) {
    return <Badge tone="accent" title="Synced automatically from public post metadata">Auto</Badge>;
  }
  if (source === "manual") return <Badge tone="warn" title="Entered manually">Manual</Badge>;
  return <Badge title="No metrics available">Unavailable</Badge>;
}
