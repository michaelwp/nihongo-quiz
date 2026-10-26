import type { QuizSummary } from "../components/EnglishQuiz";

export interface AuditEntry {
  id: string;
  at: string;
  action: string;
  outcome: "success" | "failure";
  actor: { id: string | null; email: string | null };
  target?: string | null;
  details?: Record<string, unknown>;
  ip: string | null;
}

export interface AuditPage {
  entries: AuditEntry[];
  /** Pass as `before` to load the next (older) page; null when there's no more. */
  nextBefore: string | null;
}

export async function fetchAuditPage(filters: {
  before?: string | null;
  action?: string;
  email?: string;
}): Promise<AuditPage> {
  const params = new URLSearchParams({ limit: "50" });
  if (filters.before) params.set("before", filters.before);
  if (filters.action) params.set("action", filters.action);
  if (filters.email?.trim()) params.set("email", filters.email.trim());
  const res = await fetch(`/api/admin/audit?${params}`, { credentials: "include" });
  if (!res.ok) throw new Error(`Could not load the audit trail (HTTP ${res.status}).`);
  return (await res.json()) as AuditPage;
}

/** Fire-and-forget: a lost audit event must never disturb the quiz. */
export function reportQuizFinished(summary: QuizSummary): void {
  void fetch("/api/events/quiz-finished", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(summary),
  }).catch(() => {});
}
