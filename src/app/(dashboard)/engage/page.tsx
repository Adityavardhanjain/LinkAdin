import { requireUser } from "@/lib/auth";
import { isLinkedInConfigured } from "@/lib/env";
import { EngageAssistant } from "@/components/engage-assistant";
import { Notice, PageHeader } from "@/components/ui";
import { getConnectionStatus } from "@/server/services/publishing/tokens";

export const metadata = { title: "Engage" };

export default async function EngagePage() {
  const { user } = await requireUser();
  const conn = await getConnectionStatus(user.id);
  const canPostApi = isLinkedInConfigured() && conn.connected && conn.canPost;

  return (
    <>
      <PageHeader
        title="Comment Assistant"
        description="Leave thoughtful, human-approved comments on larger peers' posts to multiply profile views and first-hour reach."
      />

      <div className="mb-6">
        <Notice tone="neutral" title="No auto-commenting — always your call">
          Auto-commenting on other people&apos;s posts violates LinkedIn terms and gets flagged quickly. Paste a post here to draft two concise, grounded options, edit in your own voice, and click <strong>Post as me</strong> (or <strong>Copy</strong>).
        </Notice>
      </div>

      <EngageAssistant canPostApi={canPostApi} />
    </>
  );
}
