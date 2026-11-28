import { arxivConnector } from "./arxiv";
import { githubReleasesConnector } from "./github-releases";
import { hackerNewsConnector } from "./hacker-news";
import { rssConnector } from "./rss";
import type { SourceConnector } from "./types";

/**
 * Connector registry. Adding a new source TYPE = one file + one line here.
 * Adding a new source INSTANCE (e.g. another RSS feed) needs no code — use the
 * Sources page in the dashboard.
 */
const connectors: SourceConnector<never>[] = [
  rssConnector as SourceConnector<never>,
  arxivConnector as SourceConnector<never>,
  githubReleasesConnector as SourceConnector<never>,
  hackerNewsConnector as SourceConnector<never>,
];

const byId = new Map(connectors.map((c) => [c.id, c]));

export function getConnector(id: string): SourceConnector<unknown> | undefined {
  return byId.get(id) as SourceConnector<unknown> | undefined;
}

export function listConnectors() {
  return connectors.map((c) => ({
    id: c.id,
    label: c.label,
    description: c.description,
    defaultCredibility: c.defaultCredibility,
    fields: c.fields,
  }));
}

export type { RawItem, SourceConnector, ConnectorContext } from "./types";
