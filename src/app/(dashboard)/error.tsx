"use client";

import { Button, Card } from "@/components/ui";

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Card className="mx-auto max-w-lg p-8 text-center">
      <p className="font-serif text-xl text-ink">Something went wrong</p>
      <p className="mt-2 text-sm text-ink-soft">{error.message || "An unexpected error occurred while loading this page."}</p>
      {error.message?.includes("environment variable") && (
        <p className="mt-2 text-xs text-ink-faint">Check your environment configuration (see README → Setup) and redeploy.</p>
      )}
      <Button className="mt-5" onClick={reset}>
        Try again
      </Button>
    </Card>
  );
}
