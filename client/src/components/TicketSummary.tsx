import { AlertCircleIcon, SparklesIcon } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { aiErrorMessage } from "@/lib/api-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

// "Summarize" button with an AI summary of the ticket and its replies
// (POST /api/tickets/:id/summary). It's a mutation, not a cached query, so
// every click generates a fresh summary that includes the latest replies.
export default function TicketSummary({ ticketId }: { ticketId: number }) {
  const summarize = useMutation({
    mutationFn: async () =>
      (await api.post<{ summary: string }>(`/tickets/${ticketId}/summary`)).data
        .summary,
  });

  return (
    <div className="space-y-3">
      <Button
        variant="outline"
        disabled={summarize.isPending}
        onClick={() => summarize.mutate()}
      >
        <SparklesIcon data-icon="inline-start" />
        {summarize.isPending ? "Summarizing…" : "Summarize"}
      </Button>

      {summarize.isError && (
        <Alert variant="destructive">
          <AlertCircleIcon />
          <AlertDescription>{aiErrorMessage(summarize.error)}</AlertDescription>
        </Alert>
      )}

      {(summarize.isPending || summarize.isSuccess) && (
        <Card aria-labelledby="ticket-summary-title">
          <CardHeader>
            <CardTitle id="ticket-summary-title">Summary</CardTitle>
          </CardHeader>
          <CardContent aria-live="polite">
            {summarize.isPending ? (
              <div role="status" aria-busy="true" className="space-y-2">
                <span className="sr-only">Generating summary…</span>
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : (
              // Plain text from the model; React escapes it.
              <p className="text-sm break-words">{summarize.data}</p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
