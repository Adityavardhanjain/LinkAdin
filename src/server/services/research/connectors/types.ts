import type { z } from "zod";
import type { Credibility } from "@/lib/types";

/** A single item as reported by a source. Never synthesised — only parsed from the response. */
export interface RawItem {
  title: string;
  url: string;
  publishedAt: string | null;
  authors: string[];
  summary: string;
  externalId?: string;
  /** Optional link to a discussion page (e.g. HN thread) for later corroboration. */
  discussionUrl?: string;
  /** Connector-specific hints, e.g. { preprint: true }. */
  meta?: Record<string, unknown>;
}

export interface ConnectorContext {
  userAgent: string;
  githubToken?: string;
  /** Items older than this are skipped. */
  since: Date;
  limit: number;
  fetchImpl?: typeof fetch;
}

export interface ConfigField {
  key: string;
  label: string;
  type: "text" | "url" | "number" | "boolean";
  required?: boolean;
  placeholder?: string;
  help?: string;
}

/**
 * A source connector. To add a new source type, implement this interface in a new
 * file and register it in ./index.ts. Instances of a type (e.g. a specific RSS
 * feed) are configured from the dashboard without code changes.
 */
export interface SourceConnector<C = Record<string, unknown>> {
  id: string;
  label: string;
  description: string;
  defaultCredibility: Credibility;
  fields: ConfigField[];
  configSchema: z.ZodType<C>;
  fetch(config: C, ctx: ConnectorContext): Promise<RawItem[]>;
}
