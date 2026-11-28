import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  apiGetThreatJourneys,
  apiGetThreatStats,
} from "../../lib/api/endpoints";
import {
  Button,
  Badge,
  Input,
  Select,
  CopyChip,
  Skeleton,
  EmptyState,
  Pagination,
} from "../../ui";
import {
  ShieldAlert,
  ShieldCheck,
  Search,
  RefreshCw,
  Eye,
  Lock,
  Ban,
  Activity,
  Globe,
  Flame,
} from "lucide-react";
import { formatRelativeTime } from "../../lib/utils/formatters";
import ThreatJourneyTimelineModal from "./ThreatJourneyTimelineModal";

export default function ThreatJourneysPage() {
  const [page, setPage] = useState(1);
  const [range, setRange] = useState("7d");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedJourneyId, setSelectedJourneyId] = useState(null);

  // Fetch KPI statistics
  const { data: stats, refetch: refetchStats } = useQuery({
    queryKey: ["platform", "threatStats"],
    queryFn: () => apiGetThreatStats().then((r) => r.data),
    refetchInterval: 30000,
  });

  // Fetch paginated threat journeys
  const {
    data: journeysResponse,
    isLoading,
    refetch: refetchJourneys,
    isFetching,
  } = useQuery({
    queryKey: ["platform", "threats", page, range, severityFilter, categoryFilter, statusFilter, search],
    queryFn: () =>
      apiGetThreatJourneys({
        page,
        limit: 15,
        range,
        severity: severityFilter !== "all" ? severityFilter : undefined,
        category: categoryFilter !== "all" ? categoryFilter : undefined,
        status: statusFilter !== "all" ? statusFilter : undefined,
        search: search || undefined,
      }).then((r) => r.data),
    refetchInterval: 20000,
  });

  const refreshAll = () => {
    refetchStats();
    refetchJourneys();
  };

  const journeys = journeysResponse?.items || [];
  const pagination = journeysResponse?.pagination || { total: 0, page: 1, pages: 1 };

  const getSeverityBadge = (sev) => {
    switch (sev) {
      case "critical":
        return <Badge variant="danger" size="xs">CRITICAL</Badge>;
      case "high":
        return <Badge variant="danger" size="xs">HIGH</Badge>;
      case "medium":
        return <Badge variant="warning" size="xs">MEDIUM</Badge>;
      case "low":
        return <Badge variant="neutral" size="xs">LOW</Badge>;
      default:
        return <Badge variant="neutral" size="xs">{sev || "INFO"}</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--platform-text-primary)]">
              Malicious Threat Journeys & IP Forensics
            </h1>
            <Badge variant="neutral" size="sm" className="font-mono">
              <Lock className="w-3 h-3 mr-1" />
              Live Defense
            </Badge>
          </div>
          <p className="text-xs text-[var(--platform-text-muted)] mt-1">
            Reconstruct and investigate malicious user flows, attacking IP addresses, injection probes, and unauthorized privilege escalation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Range Picker */}
          <div className="flex rounded-lg border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-subtle)] p-0.5 text-xs">
            {["today", "7d", "30d"].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRange(r);
                  setPage(1);
                }}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  range === r
                    ? "bg-[var(--platform-surface-raised)] text-[var(--platform-text-primary)] shadow-sm"
                    : "text-[var(--platform-text-muted)] hover:text-[var(--platform-text-primary)]"
                }`}
              >
                {r === "today" ? "Today" : r}
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={refreshAll}
            loading={isFetching}
          >
            <RefreshCw className="w-4 h-4 mr-1.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Stats Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-raised)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)]">
            <span>Threats Past 24h</span>
            <Flame className="w-4 h-4 text-rose-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-[var(--platform-text-primary)]">
            {stats?.past24HoursThreats ?? 0}
          </p>
          <p className="mt-1 text-[11px] text-[var(--platform-text-muted)]">
            Total lifetime incidents: {stats?.totalThreatCount ?? 0}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-raised)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)]">
            <span>Blocked IP Addresses</span>
            <Ban className="w-4 h-4 text-rose-500" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-rose-400">
            {stats?.blockedIpsCount ?? 0}
          </p>
          <p className="mt-1 text-[11px] text-[var(--platform-text-muted)]">
            Active firewall & blacklist rules
          </p>
        </div>

        <div className="p-4 rounded-xl border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-raised)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)]">
            <span>Top Attack Vector</span>
            <Activity className="w-4 h-4 text-amber-400" />
          </div>
          <p className="mt-2 font-mono text-lg font-bold text-[var(--platform-text-primary)] truncate">
            {stats?.categoryBreakdown?.[0]?.category || "None Detected"}
          </p>
          <p className="mt-1 text-[11px] text-[var(--platform-text-muted)]">
            {stats?.categoryBreakdown?.[0]?.count ? `${stats.categoryBreakdown[0].count} probes recorded` : "Zero violations"}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-raised)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)]">
            <span>Active Defense</span>
            <Globe className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 font-mono text-lg font-bold text-emerald-400">
            Monitoring
          </p>
          <p className="mt-1 text-[11px] text-[var(--platform-text-muted)]">
            Inspecting query, payloads & 403s
          </p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row items-center justify-between gap-3 p-3 rounded-lg bg-[var(--platform-surface-raised)] border border-[var(--platform-border-subtle)]">
        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--platform-text-muted)]" />
            <Input
              placeholder="Search IP, user email, or route..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="pl-8 text-xs h-8"
            />
          </div>

          <Select
            value={severityFilter}
            onChange={(val) => {
              setSeverityFilter(val);
              setPage(1);
            }}
            options={[
              { value: "all", label: "All Severities" },
              { value: "critical", label: "Critical" },
              { value: "high", label: "High" },
              { value: "medium", label: "Medium" },
              { value: "low", label: "Low" },
            ]}
            className="w-36 text-xs h-8"
          />

          <Select
            value={categoryFilter}
            onChange={(val) => {
              setCategoryFilter(val);
              setPage(1);
            }}
            options={[
              { value: "all", label: "All Threat Categories" },
              { value: "injection_probe", label: "NoSQL / SQL / XSS Injection" },
              { value: "privilege_escalation", label: "Privilege Escalation" },
              { value: "idor_attempt", label: "Cross-Tenant / IDOR" },
              { value: "brute_force", label: "Brute Force / Stuffing" },
              { value: "auth_anomaly", label: "Token / Session Anomaly" },
              { value: "csrf_violation", label: "CSRF Origin Violation" },
              { value: "reconnaissance_scan", label: "Recon / Scanner Probe" },
              { value: "rate_limit_spike", label: "Rate Limit Spike" },
              { value: "suspicious_payload", label: "Suspicious Payload" },
            ]}
            className="w-44 text-xs h-8"
          />

          <Select
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val);
              setPage(1);
            }}
            options={[
              { value: "all", label: "All Statuses" },
              { value: "open", label: "Open Incidents" },
              { value: "blocked", label: "Blocked IPs" },
              { value: "resolved", label: "Resolved" },
              { value: "false_positive", label: "False Positive" },
            ]}
            className="w-36 text-xs h-8"
          />
        </div>
      </div>

      {/* Journeys Table */}
      <div className="rounded-xl border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-raised)] overflow-hidden">
        {isLoading ? (
          <div className="p-6 space-y-3">
            {[...Array(5)].map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : journeys.length === 0 ? (
          <div className="p-12 text-center">
            <EmptyState
              icon={ShieldCheck}
              title="No Malicious Flows Detected"
              description="No suspicious user journeys or attacking IP addresses match your active filters."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--platform-border-subtle)] bg-[var(--platform-surface-subtle)] text-[var(--platform-text-muted)]">
                <tr>
                  <th className="py-3 px-4 font-medium">Attacker IP & Device</th>
                  <th className="py-3 px-4 font-medium">Actor Identity</th>
                  <th className="py-3 px-4 font-medium">Severity</th>
                  <th className="py-3 px-4 font-medium">Primary Violation</th>
                  <th className="py-3 px-4 font-medium">Flow Steps</th>
                  <th className="py-3 px-4 font-medium">Last Active</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--platform-border-subtle)] text-[var(--platform-text-primary)]">
                {journeys.map((j) => (
                  <tr
                    key={j.journeyId}
                    className="hover:bg-[var(--platform-surface-subtle)] transition-colors"
                  >
                    {/* IP & Device */}
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-[var(--platform-text-primary)]">
                          {j.ip}
                        </span>
                        <CopyChip value={j.ip} size="xs" />
                      </div>
                      <p className="text-[11px] text-[var(--platform-text-muted)] capitalize">
                        {j.device} · {j.browser} ({j.os})
                      </p>
                    </td>

                    {/* Actor Identity */}
                    <td className="py-3.5 px-4">
                      {j.user ? (
                        <div>
                          <p className="font-medium text-[var(--platform-text-primary)]">
                            {j.user.email}
                          </p>
                          <span className="text-[10px] uppercase text-[var(--platform-text-muted)]">
                            Role: {j.user.role || "User"}
                          </span>
                        </div>
                      ) : (
                        <div>
                          <span className="text-[11px] font-mono text-[var(--platform-text-muted)]">
                            Anonymous Attacker
                          </span>
                        </div>
                      )}
                    </td>

                    {/* Severity */}
                    <td className="py-3.5 px-4">
                      {getSeverityBadge(j.severity)}
                    </td>

                    {/* Primary Violation */}
                    <td className="py-3.5 px-4 max-w-xs">
                      <p className="font-semibold text-rose-400 truncate">
                        {j.primaryTitle || "Security Alert"}
                      </p>
                      <p className="text-[10px] text-[var(--platform-text-muted)] truncate">
                        Categories: {j.categories.join(", ") || "suspicious"}
                      </p>
                    </td>

                    {/* Flow Steps & Duration */}
                    <td className="py-3.5 px-4 text-[var(--platform-text-muted)]">
                      <span className="font-medium text-[var(--platform-text-primary)]">
                        {j.totalEvents} events
                      </span>{" "}
                      ({j.maliciousCount} threats)
                      <p className="text-[10px]">{j.durationSeconds}s duration</p>
                    </td>

                    {/* Last Active */}
                    <td className="py-3.5 px-4 whitespace-nowrap text-[var(--platform-text-muted)]">
                      <p className="text-xs text-[var(--platform-text-primary)]">
                        {formatRelativeTime(j.lastActiveAt)}
                      </p>
                      <p className="text-[10px] font-mono">
                        {new Date(j.lastActiveAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                      </p>
                    </td>

                    {/* Status */}
                    <td className="py-3.5 px-4">
                      {j.status === "blocked" ? (
                        <Badge variant="danger" size="xs">Blocked</Badge>
                      ) : j.status === "resolved" ? (
                        <Badge variant="success" size="xs">Resolved</Badge>
                      ) : (
                        <Badge variant="warning" size="xs">Open</Badge>
                      )}
                    </td>

                    {/* Action */}
                    <td className="py-3.5 px-4 text-right">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => setSelectedJourneyId(j.journeyId)}
                      >
                        <Eye className="w-3.5 h-3.5 mr-1" />
                        Investigate Flow
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {pagination.pages > 1 && (
          <div className="p-3 border-t border-[var(--platform-border-subtle)] flex items-center justify-between">
            <span className="text-xs text-[var(--platform-text-muted)]">
              Page {pagination.page} of {pagination.pages} ({pagination.total} incident sessions)
            </span>
            <Pagination
              currentPage={pagination.page}
              totalPages={pagination.pages}
              onPageChange={(p) => setPage(p)}
            />
          </div>
        )}
      </div>

      {/* Interactive Forensics Timeline Modal */}
      {selectedJourneyId && (
        <ThreatJourneyTimelineModal
          journeyId={selectedJourneyId}
          onClose={() => setSelectedJourneyId(null)}
        />
      )}
    </div>
  );
}
