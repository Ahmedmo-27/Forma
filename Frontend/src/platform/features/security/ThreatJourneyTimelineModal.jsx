import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  apiGetThreatJourneyTimeline,
  apiBlockThreatIp,
  apiUpdateThreatStatus,
} from "../../lib/api/endpoints";
import {
  Button,
  Badge,
  CopyChip,
  Skeleton,
} from "../../ui";
import {
  ShieldAlert,
  ShieldCheck,
  Ban,
  Clock,
  Globe,
  Monitor,
  CheckCircle2,
  X,
  AlertTriangle,
  Code2,
} from "lucide-react";
import { formatDate, formatRelativeTime } from "../../lib/utils/formatters";

export default function ThreatJourneyTimelineModal({ journeyId, onClose }) {
  const queryClient = useQueryClient();
  const [actionMessage, setActionMessage] = useState(null);

  const { data: details, isLoading, error } = useQuery({
    queryKey: ["platform", "threatTimeline", journeyId],
    queryFn: () => apiGetThreatJourneyTimeline(journeyId).then((r) => r.data),
    enabled: Boolean(journeyId),
  });

  const blockMutation = useMutation({
    mutationFn: (ip) => apiBlockThreatIp({ ip }),
    onSuccess: (_, ip) => {
      setActionMessage(`IP ${ip} has been blocked.`);
      queryClient.invalidateQueries({ queryKey: ["platform", "threats"] });
      queryClient.invalidateQueries({ queryKey: ["platform", "threatTimeline", journeyId] });
    },
  });

  const statusMutation = useMutation({
    mutationFn: (status) => apiUpdateThreatStatus(journeyId, { status }),
    onSuccess: (_, status) => {
      setActionMessage(`Threat journey marked as ${status}.`);
      queryClient.invalidateQueries({ queryKey: ["platform", "threats"] });
      queryClient.invalidateQueries({ queryKey: ["platform", "threatTimeline", journeyId] });
    },
  });

  if (!journeyId) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-hidden"
      onClick={onClose}
    >
      <div
        className="relative flex flex-col max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-xl border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-raised)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--platform-border-subtle)] p-4 sm:p-5 bg-[var(--platform-surface)] z-10 shrink-0">
          <div className="min-w-0 pr-4">
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[var(--platform-text-primary)] truncate">
                Forensic Threat Journey Timeline
              </h2>
              {details?.status === "blocked" ? (
                <Badge variant="danger" size="xs">Blocked</Badge>
              ) : details?.status === "resolved" ? (
                <Badge variant="success" size="xs">Resolved</Badge>
              ) : (
                <Badge variant="warning" size="xs">Open Incident</Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--platform-text-muted)] font-mono truncate">
              {journeyId}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[var(--platform-text-muted)] hover:bg-[var(--platform-surface-subtle)] hover:text-[var(--platform-text-primary)] transition-colors"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {actionMessage && (
            <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--platform-surface-subtle)] border border-[var(--platform-border-subtle)] text-xs text-[var(--platform-text-primary)]">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                {actionMessage}
              </span>
              <button
                type="button"
                onClick={() => setActionMessage(null)}
                className="text-[var(--platform-text-muted)] hover:text-[var(--platform-text-primary)]"
              >
                Dismiss
              </button>
            </div>
          )}

          {isLoading ? (
            <div className="space-y-4 py-8">
              <Skeleton className="h-20 w-full rounded-lg" />
              <Skeleton className="h-40 w-full rounded-lg" />
            </div>
          ) : error || !details ? (
            <div className="p-8 text-center text-xs text-[var(--platform-danger)]">
              {error?.message || "Failed to load forensic timeline for this threat session."}
            </div>
          ) : (
            <>
              {/* Offending Profile Card */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-lg border border-[var(--platform-border-subtle)] bg-[var(--platform-surface)] text-xs">
                <div>
                  <span className="text-[11px] text-[var(--platform-text-muted)] block">Attacker IP:</span>
                  <div className="mt-1 flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-[var(--platform-text-primary)]">{details.ip}</span>
                    <CopyChip value={details.ip} size="xs" />
                  </div>
                </div>

                <div>
                  <span className="text-[11px] text-[var(--platform-text-muted)] block">Actor Identity:</span>
                  <p className="mt-1 font-medium text-[var(--platform-text-primary)] truncate">
                    {details.user ? `${details.user.email} (${details.user.role})` : "Anonymous / Attacker"}
                  </p>
                </div>

                <div>
                  <span className="text-[11px] text-[var(--platform-text-muted)] block">Device & OS:</span>
                  <p className="mt-1 capitalize text-[var(--platform-text-primary)] truncate">
                    {details.device} · {details.browser} ({details.os})
                  </p>
                </div>

                <div>
                  <span className="text-[11px] text-[var(--platform-text-muted)] block">Threat Summary:</span>
                  <p className="mt-1 text-[var(--platform-danger)] font-semibold">
                    {details.maliciousEvents} malicious / {details.totalEvents} events
                  </p>
                </div>
              </div>

              {/* Mitigation Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-subtle)]">
                <span className="text-xs text-[var(--platform-text-muted)] flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-amber-400" />
                  Forensic Investigation Actions:
                </span>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="danger"
                    size="xs"
                    onClick={() => blockMutation.mutate(details.ip)}
                    loading={blockMutation.isPending}
                    disabled={details.status === "blocked"}
                  >
                    <Ban className="w-3.5 h-3.5 mr-1" />
                    Block IP
                  </Button>

                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => statusMutation.mutate("resolved")}
                    loading={statusMutation.isPending}
                    disabled={details.status === "resolved"}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1 text-emerald-400" />
                    Mark Resolved
                  </Button>

                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => statusMutation.mutate("false_positive")}
                    loading={statusMutation.isPending}
                  >
                    False Positive
                  </Button>
                </div>
              </div>

              {/* Chronological Step-by-Step Flow */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)]">
                  Event Flow Sequence ({details.timeline.length} Steps)
                </h3>

                <div className="relative border-l-2 border-[var(--platform-border-subtle)] ml-3 pl-6 space-y-6">
                  {details.timeline.map((step, idx) => {
                    const isExploit = step.isMalicious;
                    let dotColor = "bg-[var(--platform-text-muted)] border-[var(--platform-surface-raised)]";
                    if (isExploit) {
                      dotColor =
                        step.severity === "critical" || step.severity === "high"
                          ? "bg-rose-500 border-rose-600 ring-4 ring-rose-500/20"
                          : "bg-amber-400 border-amber-500 ring-4 ring-amber-500/20";
                    }

                    return (
                      <div key={step._id || idx} className="relative">
                        {/* Dot */}
                        <div
                          className={`absolute -left-[31px] top-1 h-3 w-3 rounded-full border ${dotColor}`}
                        />

                        {/* Step Header */}
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-semibold ${
                                isExploit
                                  ? "text-rose-400"
                                  : "text-[var(--platform-text-primary)]"
                              }`}
                            >
                              {step.title}
                            </span>
                            {isExploit ? (
                              <Badge
                                variant={
                                  step.severity === "critical"
                                    ? "danger"
                                    : step.severity === "high"
                                    ? "danger"
                                    : "warning"
                                }
                                size="xs"
                              >
                                {step.category}
                              </Badge>
                            ) : (
                              <Badge variant="neutral" size="xs">
                                Ambient Flow
                              </Badge>
                            )}
                          </div>

                          <span className="text-[11px] font-mono text-[var(--platform-text-muted)]">
                            {new Date(step.timestamp).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                              second: "2-digit",
                            })}
                          </span>
                        </div>

                        {/* Request Route & Status Code */}
                        <div className="mt-1 flex items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-[10px] uppercase px-1.5 py-0.5 rounded bg-[var(--platform-surface-subtle)] text-[var(--platform-text-primary)] border border-[var(--platform-border-subtle)]">
                            {step.method}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--platform-text-muted)] break-all">
                            {step.endpoint}
                          </span>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.2 rounded ${
                              step.statusCode >= 500
                                ? "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                                : step.statusCode >= 400
                                ? "bg-amber-500/10 text-amber-300 border border-amber-500/20"
                                : "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                            }`}
                          >
                            HTTP {step.statusCode}
                          </span>
                        </div>

                        {/* Signature Details Box */}
                        {step.signatureMatched && (
                          <div className="mt-2 p-2 rounded border border-[var(--platform-border-subtle)] bg-[var(--platform-surface)] font-mono text-[11px] text-rose-300 break-all">
                            <span className="text-[var(--platform-text-muted)] mr-1">Signature Matched:</span>
                            {step.signatureMatched}
                          </div>
                        )}

                        {/* Query / Payload Snippet */}
                        {step.querySnippet && Object.keys(step.querySnippet).length > 0 && (
                          <div className="mt-1 p-2 rounded border border-[var(--platform-border-subtle)] bg-[var(--platform-surface)] font-mono text-[10px] text-[var(--platform-text-muted)]">
                            <span className="text-[var(--platform-text-primary)] block font-semibold mb-0.5">
                              Query Parameters:
                            </span>
                            <pre className="overflow-x-auto">
                              {JSON.stringify(step.querySnippet, null, 2)}
                            </pre>
                          </div>
                        )}

                        {step.payloadSnippet && Object.keys(step.payloadSnippet).length > 0 && (
                          <div className="mt-1 p-2 rounded border border-[var(--platform-border-subtle)] bg-[var(--platform-surface)] font-mono text-[10px] text-[var(--platform-text-muted)]">
                            <span className="text-[var(--platform-text-primary)] block font-semibold mb-0.5">
                              Request Payload (Sanitized):
                            </span>
                            <pre className="overflow-x-auto">
                              {JSON.stringify(step.payloadSnippet, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--platform-border-subtle)] p-3 sm:p-4 bg-[var(--platform-surface)] shrink-0">
          <span className="text-[11px] text-[var(--platform-text-muted)]">
            Forensic Log Retention: 60 Days Auto-Purge
          </span>
          <Button variant="outline" size="sm" onClick={onClose}>
            Close Timeline
          </Button>
        </div>
      </div>
    </div>
  );
}
