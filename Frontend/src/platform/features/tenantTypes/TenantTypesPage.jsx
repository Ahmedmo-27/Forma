import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  apiGetTenantTypes,
  apiArchiveTenantType,
  apiGetFeatures,
  apiGetRoles,
} from "../../lib/api/endpoints";
import {
  Button,
  Badge,
  Skeleton,
  EmptyState,
  Callout,
  Input,
  Select,
  Tabs,
  TabsList,
  TabTrigger,
  TabContent,
  platformToast,
} from "../../ui";
import { ConfirmDialog } from "../../shell/ConfirmDialog";
import TenantTypeWizard from "./TenantTypeWizard";
import TypeImpactModal from "./TypeImpactModal";
import {
  Plus,
  Archive,
  Edit2,
  Layers,
  Users,
  Activity,
  Package,
  Check,
  HardDrive,
  MessageSquare,
} from "lucide-react";
import { formatCurrency } from "../../lib/utils/formatters";
import EntitlementKindBadge from "../../components/EntitlementKindBadge";
import { sortEntitlements, buildModuleGroupProgress } from "../../lib/entitlementMeta";

export default function TenantTypesPage() {
  const [activeTab, setActiveTab] = useState("types");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [typeToEdit, setTypeToEdit] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [archiving, setArchiving] = useState(false);
  const [impactType, setImpactType] = useState(null);
  const [impactOpen, setImpactOpen] = useState(false);
  const [matrixFilter, setMatrixFilter] = useState("all");
  const [matrixSearch, setMatrixSearch] = useState("");

  const {
    data: types = [],
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["platform", "tenant-types"],
    queryFn: () => apiGetTenantTypes().then((r) => r.data),
  });

  const { data: features = [], isLoading: featuresLoading } = useQuery({
    queryKey: ["platform", "features"],
    queryFn: () => apiGetFeatures().then((r) => r.data),
  });

  const { data: roles = [] } = useQuery({
    queryKey: ["platform", "roles"],
    queryFn: () => apiGetRoles().then((r) => r.data).catch(() => []),
  });

  const activeTypes = types.filter((t) => t.visibility !== "archived");
  const matrixFeatures = sortEntitlements(features);

  async function confirmArchive() {
    if (!archiveTarget) return;
    setArchiving(true);
    try {
      await apiArchiveTenantType(archiveTarget._id || archiveTarget.id);
      platformToast.success("Tenant type archived");
      setArchiveTarget(null);
      refetch();
    } catch (err) {
      platformToast.error(err?.response?.data?.message || "Archive failed");
    } finally {
      setArchiving(false);
    }
  }

  function openCreate() {
    setTypeToEdit(null);
    setWizardOpen(true);
  }

  function openEdit(type) {
    setTypeToEdit(type);
    setWizardOpen(true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--platform-text-primary)]">
              Tenant Types & Entitlements
            </h1>
            <Badge variant="neutral" size="sm" className="font-mono">
              Live Defaults
            </Badge>
          </div>
          <p className="text-xs text-[var(--platform-text-muted)] mt-1">
            Default features, roles, privileges, limits, and 3/6/12 pricing per gym type.
            Per-tenant overrides live on Gyms &amp; Tenants.
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="w-4 h-4 mr-1" />
          New type
        </Button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="p-4 rounded-lg bg-[var(--platform-surface-raised)] border border-[var(--platform-border-subtle)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)] mb-1">
            <span>Active Types</span>
            <Package className="w-4 h-4 text-[var(--platform-accent)]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[var(--platform-text-primary)]">
            {activeTypes.length}
          </div>
        </div>
        <div className="p-4 rounded-lg bg-[var(--platform-surface-raised)] border border-[var(--platform-border-subtle)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)] mb-1">
            <span>Feature Catalog</span>
            <Layers className="w-4 h-4 text-[var(--platform-info)]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[var(--platform-text-primary)]">
            {features.length}
          </div>
        </div>
        <div className="p-4 rounded-lg bg-[var(--platform-surface-raised)] border border-[var(--platform-border-subtle)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)] mb-1">
            <span>Staff Roles</span>
            <Users className="w-4 h-4 text-[var(--platform-success)]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[var(--platform-text-primary)]">
            {roles.length}
          </div>
        </div>
        <div className="p-4 rounded-lg bg-[var(--platform-surface-raised)] border border-[var(--platform-border-subtle)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)] mb-1">
            <span>Archived</span>
            <Archive className="w-4 h-4 text-[var(--platform-text-muted)]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[var(--platform-text-muted)]">
            {types.filter((t) => t.visibility === "archived").length}
          </div>
        </div>
      </div>

      <Tabs value={activeTab} onChange={setActiveTab}>
        <TabsList>
          <TabTrigger value="types">Types ({activeTypes.length})</TabTrigger>
          <TabTrigger value="matrix">Entitlements Matrix</TabTrigger>
          <TabTrigger value="roles">Staff Roles ({roles.length})</TabTrigger>
        </TabsList>

        <TabContent value="types" className="space-y-4 mt-4">
          <Callout variant="info">
            Type defaults apply live to all tenants on that type. Use Customize Entitlements
            on a tenant for gym-specific add/remove overrides.
          </Callout>

          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : !types.length ? (
            <EmptyState
              title="No tenant types yet"
              description="Run seedTenantTypes or create one with the wizard."
              action={<Button onClick={openCreate}>Create type</Button>}
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {types.map((type) => {
                const isArchived = type.visibility === "archived" || !type.isActive;
                return (
                  <div
                    key={type._id || type.key}
                    className={`rounded-xl border bg-[var(--platform-surface)] p-4 flex flex-col justify-between ${
                      isArchived
                        ? "border-[var(--platform-border-subtle)] opacity-75"
                        : "border-[var(--platform-border)]"
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="text-sm font-semibold">{type.name}</h2>
                            <Badge>{type.key}</Badge>
                            {type.isBuiltIn ? <Badge variant="neutral">Built-in</Badge> : null}
                            {isArchived ? <Badge variant="danger">Archived</Badge> : null}
                          </div>
                          <p className="text-xs text-[var(--platform-text-muted)] mt-1">
                            {type.description || "No description"}
                          </p>
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                        <div className="p-2 rounded bg-[var(--platform-canvas)] border border-[var(--platform-border-subtle)]">
                          <div className="text-[10px] text-[var(--platform-text-muted)]">Members</div>
                          <span className="font-mono font-semibold">
                            {type.limits?.maxMembers ?? "—"}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-[var(--platform-canvas)] border border-[var(--platform-border-subtle)]">
                          <div className="text-[10px] text-[var(--platform-text-muted)]">Staff</div>
                          <span className="font-mono font-semibold">
                            {type.limits?.maxStaff ?? "—"}
                          </span>
                        </div>
                        <div className="p-2 rounded bg-[var(--platform-canvas)] border border-[var(--platform-border-subtle)]">
                          <div className="text-[10px] text-[var(--platform-text-muted)]">Branches</div>
                          <span className="font-mono font-semibold">
                            {type.limits?.maxBranches ?? "—"}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-[var(--platform-text-secondary)]">
                        <span className="inline-flex items-center gap-1">
                          <HardDrive className="w-3.5 h-3.5" />
                          {type.fairUseCaps?.storageGb ?? 25} GB
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="w-3.5 h-3.5" />
                          {type.fairUseCaps?.whatsappMessagesMonthly ?? 0} WA/mo
                        </span>
                        <Badge variant="neutral" size="xs" className="font-mono">
                          {type.features?.length || 0} features
                        </Badge>
                      </div>

                      <div className="mt-2 text-xs text-[var(--platform-text-muted)]">
                        Roles: {(type.allowedRoles || []).join(", ") || "—"}
                      </div>
                      <div className="mt-1 text-xs text-[var(--platform-text-muted)]">
                        Behavior:{" "}
                        {[
                          type.behavior?.openGymDropIns && "open-gym",
                          type.behavior?.sessionDropIns && "session drop-ins",
                          type.behavior?.sessionsAndSchedule && "sessions",
                        ]
                          .filter(Boolean)
                          .join(", ") || "none"}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2 text-xs">
                        {(type.prices || []).map((p) => (
                          <span
                            key={p.periodMonths}
                            className="rounded-full border border-[var(--platform-border)] px-2 py-0.5"
                          >
                            {p.periodMonths}m · {formatCurrency(p.amount, p.currency || "EGP")}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-[var(--platform-border-subtle)] flex items-center justify-between gap-2">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setImpactType(type);
                          setImpactOpen(true);
                        }}
                      >
                        Impact
                      </Button>
                      <div className="flex items-center gap-1.5">
                        {!type.isBuiltIn && !isArchived ? (
                          <Button
                            variant="ghost"
                            size="xs"
                            className="text-[var(--platform-danger)]"
                            onClick={() => setArchiveTarget(type)}
                          >
                            <Archive className="w-3.5 h-3.5 mr-1" />
                            Archive
                          </Button>
                        ) : null}
                        <Button variant="outline" size="xs" onClick={() => openEdit(type)}>
                          <Edit2 className="w-3.5 h-3.5 mr-1" />
                          Edit
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabContent>

        <TabContent value="matrix" className="space-y-4 mt-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 rounded-lg bg-[var(--platform-surface-raised)] border border-[var(--platform-border-subtle)]">
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full sm:w-auto">
              <Input
                placeholder="Filter capabilities, roles, or limits..."
                value={matrixSearch}
                onChange={(e) => setMatrixSearch(e.target.value)}
                className="w-full sm:w-72"
              />
              <Select
                value={matrixFilter}
                onChange={(e) => setMatrixFilter(e.target.value)}
                className="w-44 text-xs"
              >
                <option value="all">All Entitlements</option>
                <option value="features">Features Only</option>
                <option value="roles">Staff Roles Only</option>
                <option value="limits">Capacity Limits Only</option>
              </Select>
            </div>
            <div className="text-xs text-[var(--platform-text-muted)]">
              Comparing {activeTypes.length} active types
            </div>
          </div>

          <Callout variant="info" className="text-xs">
            <strong>Entitlements Matrix:</strong> Default features/roles/limits per gym type.
            Click <em>Edit Type</em> on a column to change type defaults (live inheritance + impact
            preview). For one gym only, use Customize Entitlements on that tenant.
          </Callout>

          {isLoading || featuresLoading ? (
            <Skeleton className="h-64 w-full rounded-xl" />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-raised)] shadow-xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--platform-border-subtle)] bg-[var(--platform-canvas)]">
                    <th className="py-4 px-4 font-semibold text-[var(--platform-text-primary)] w-72 min-w-[260px] sticky left-0 bg-[var(--platform-canvas)] z-10 shadow-[1px_0_0_0_var(--platform-border-subtle)]">
                      Capability / Entitlement
                    </th>
                    <th className="py-4 px-3 font-semibold text-[var(--platform-text-muted)] w-28 text-center">
                      Category
                    </th>
                    {activeTypes.map((t) => (
                      <th
                        key={t._id}
                        className="py-4 px-4 font-semibold text-[var(--platform-text-primary)] min-w-[170px] text-center border-l border-[var(--platform-border-subtle)]"
                      >
                        <div className="flex flex-col items-center gap-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-sm">{t.name}</span>
                            {t.isBuiltIn ? (
                              <Badge variant="neutral" size="xs">
                                Built-in
                              </Badge>
                            ) : null}
                          </div>
                          <span className="font-mono text-xs text-[var(--platform-text-secondary)]">
                            {t.key}
                          </span>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="mt-1 h-6 text-[11px] text-[var(--platform-accent)]"
                            onClick={() => openEdit(t)}
                          >
                            <Edit2 className="w-3 h-3 mr-1" />
                            Edit Type
                          </Button>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--platform-border-subtle)]">
                  {(matrixFilter === "all" || matrixFilter === "features") && (
                    <>
                      <tr className="bg-[var(--platform-surface)]/70 font-bold text-[11px] uppercase tracking-wider text-[var(--platform-text-muted)]">
                        <td
                          colSpan={2 + activeTypes.length}
                          className="py-2.5 px-4 sticky left-0 bg-[var(--platform-surface)]/70"
                        >
                          <div className="flex items-center gap-2">
                            <Layers className="w-3.5 h-3.5 text-[var(--platform-info)]" />
                            <span>
                              Features &amp; Modules ({features.length}) — open/close any via Edit
                              Type
                            </span>
                          </div>
                        </td>
                      </tr>
                      {activeTypes.some((t) =>
                        buildModuleGroupProgress(features, t.features || []).some((p) => p.nearComplete)
                      ) ? (
                        <tr className="bg-[var(--platform-warning)]/5">
                          <td
                            colSpan={2 + activeTypes.length}
                            className="py-2 px-4 text-[11px] text-[var(--platform-text-secondary)]"
                          >
                            {activeTypes.map((t) => {
                              const near = buildModuleGroupProgress(features, t.features || []).filter(
                                (p) => p.nearComplete
                              );
                              if (!near.length) return null;
                              return (
                                <div key={t._id || t.key} className="mb-1 last:mb-0">
                                  <span className="font-semibold">{t.name}:</span> close to whole
                                  module{" "}
                                  {near
                                    .map((p) => `${p.name} (${p.enabled}/${p.total})`)
                                    .join(", ")}
                                </div>
                              );
                            })}
                          </td>
                        </tr>
                      ) : null}
                      {matrixFeatures
                        .filter(
                          (f) =>
                            !matrixSearch ||
                            f.name?.toLowerCase().includes(matrixSearch.toLowerCase()) ||
                            f.key?.toLowerCase().includes(matrixSearch.toLowerCase()) ||
                            f.moduleGroupName?.toLowerCase().includes(matrixSearch.toLowerCase())
                        )
                        .map((feat) => (
                          <tr
                            key={feat._id || feat.key}
                            className="hover:bg-[var(--platform-surface)]/40 transition-colors"
                          >
                            <td className="py-3 px-4 sticky left-0 bg-[var(--platform-surface-raised)] z-10 shadow-[1px_0_0_0_var(--platform-border-subtle)]">
                              <div className="flex items-center gap-1.5 flex-wrap font-medium text-[var(--platform-text-primary)]">
                                <span>{feat.name}</span>
                                <EntitlementKindBadge feature={feat} />
                                {feat.isCore ? (
                                  <Badge variant="info" size="xs">
                                    Core
                                  </Badge>
                                ) : null}
                              </div>
                              <span className="text-[10px] font-mono text-[var(--platform-text-muted)] block">
                                {feat.key}
                                {feat.moduleGroupName ? ` · ${feat.moduleGroupName}` : ""}
                              </span>
                              {feat.pages?.length > 0 ? (
                                <span className="text-[10px] text-[var(--platform-text-secondary)] line-clamp-2 mt-0.5 block">
                                  Controls: {feat.pages.join(", ")}
                                </span>
                              ) : null}
                            </td>
                            <td className="py-3 px-3 text-center">
                              <Badge variant="neutral" size="xs" className="capitalize">
                                {feat.category || "core"}
                              </Badge>
                            </td>
                            {activeTypes.map((t) => {
                              const isIncluded = (t.features || []).includes(feat.key);
                              return (
                                <td
                                  key={t._id}
                                  className="py-3 px-4 text-center border-l border-[var(--platform-border-subtle)]"
                                >
                                  {isIncluded ? (
                                    <Badge
                                      variant="success"
                                      size="xs"
                                      className="gap-1 inline-flex items-center font-medium"
                                    >
                                      <Check className="w-3 h-3" />
                                      Included
                                    </Badge>
                                  ) : (
                                    <span className="text-[var(--platform-text-muted)] font-mono text-xs">
                                      —
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                    </>
                  )}

                  {(matrixFilter === "all" || matrixFilter === "roles") && (
                    <>
                      <tr className="bg-[var(--platform-surface)]/70 font-bold text-[11px] uppercase tracking-wider text-[var(--platform-text-muted)]">
                        <td
                          colSpan={2 + activeTypes.length}
                          className="py-2.5 px-4 sticky left-0 bg-[var(--platform-surface)]/70"
                        >
                          <div className="flex items-center gap-2">
                            <Users className="w-3.5 h-3.5 text-[var(--platform-accent)]" />
                            <span>Allowed Staff Roles ({roles.length})</span>
                          </div>
                        </td>
                      </tr>
                      {roles
                        .filter(
                          (r) =>
                            !matrixSearch ||
                            r.name?.toLowerCase().includes(matrixSearch.toLowerCase()) ||
                            r.key?.toLowerCase().includes(matrixSearch.toLowerCase())
                        )
                        .map((role) => (
                          <tr
                            key={role.key}
                            className="hover:bg-[var(--platform-surface)]/40 transition-colors"
                          >
                            <td className="py-3 px-4 sticky left-0 bg-[var(--platform-surface-raised)] z-10 shadow-[1px_0_0_0_var(--platform-border-subtle)]">
                              <div className="font-medium text-[var(--platform-text-primary)]">
                                {role.name}
                              </div>
                              <span className="text-[10px] font-mono text-[var(--platform-text-muted)] block">
                                {role.key}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-center">
                              <Badge variant="accent" size="xs">
                                {role.category || "Staff"}
                              </Badge>
                            </td>
                            {activeTypes.map((t) => {
                              const isAllowed = (t.allowedRoles || []).includes(role.key);
                              return (
                                <td
                                  key={t._id}
                                  className="py-3 px-4 text-center border-l border-[var(--platform-border-subtle)]"
                                >
                                  {isAllowed ? (
                                    <Badge
                                      variant="info"
                                      size="xs"
                                      className="gap-1 inline-flex items-center font-medium"
                                    >
                                      <Check className="w-3 h-3" />
                                      Permitted
                                    </Badge>
                                  ) : (
                                    <span className="text-[var(--platform-text-muted)] font-mono text-xs">
                                      —
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                    </>
                  )}

                  {(matrixFilter === "all" || matrixFilter === "limits") && (
                    <>
                      <tr className="bg-[var(--platform-surface)]/70 font-bold text-[11px] uppercase tracking-wider text-[var(--platform-text-muted)]">
                        <td
                          colSpan={2 + activeTypes.length}
                          className="py-2.5 px-4 sticky left-0 bg-[var(--platform-surface)]/70"
                        >
                          <div className="flex items-center gap-2">
                            <Activity className="w-3.5 h-3.5 text-[var(--platform-warning)]" />
                            <span>Operational Limits & Fair-Use Quotas</span>
                          </div>
                        </td>
                      </tr>
                      {[
                        {
                          label: "Max Active Members",
                          hint: "Hard member ceiling",
                          get: (t) => t.limits?.maxMembers ?? "—",
                        },
                        {
                          label: "Max Staff Accounts",
                          hint: "Staff user ceiling",
                          get: (t) => t.limits?.maxStaff ?? "—",
                        },
                        {
                          label: "Max Branches",
                          hint: "Location ceiling",
                          get: (t) => t.limits?.maxBranches ?? "—",
                        },
                        {
                          label: "Cloud Storage (GB)",
                          hint: "Fair-use storage",
                          get: (t) => t.fairUseCaps?.storageGb ?? "—",
                        },
                        {
                          label: "WhatsApp Msgs / Month",
                          hint: "Fair-use messaging",
                          get: (t) => t.fairUseCaps?.whatsappMessagesMonthly ?? "—",
                        },
                      ]
                        .filter(
                          (row) =>
                            !matrixSearch ||
                            row.label.toLowerCase().includes(matrixSearch.toLowerCase())
                        )
                        .map((row) => (
                          <tr
                            key={row.label}
                            className="hover:bg-[var(--platform-surface)]/40 transition-colors"
                          >
                            <td className="py-3 px-4 sticky left-0 bg-[var(--platform-surface-raised)] z-10 shadow-[1px_0_0_0_var(--platform-border-subtle)]">
                              <span className="font-medium text-[var(--platform-text-primary)]">
                                {row.label}
                              </span>
                              <span className="text-[10px] text-[var(--platform-text-muted)] block">
                                {row.hint}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-center">
                              <Badge variant="neutral" size="xs">
                                Limit
                              </Badge>
                            </td>
                            {activeTypes.map((t) => (
                              <td
                                key={t._id}
                                className="py-3 px-4 text-center border-l border-[var(--platform-border-subtle)] font-mono font-semibold text-xs"
                              >
                                {row.get(t)}
                              </td>
                            ))}
                          </tr>
                        ))}
                    </>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </TabContent>

        <TabContent value="roles" className="space-y-4 mt-4">
          <Callout variant="info">
            Roles catalog is shared. Which roles a type may use is controlled by each type&apos;s
            allowedRoles (edit via the type wizard or matrix).
          </Callout>
          <div className="grid gap-3 md:grid-cols-2">
            {roles.map((role) => (
              <div
                key={role.key}
                className="rounded-xl border border-[var(--platform-border)] bg-[var(--platform-surface)] p-4"
              >
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold">{role.name}</h3>
                  <Badge size="xs">{role.key}</Badge>
                  <Badge variant="accent" size="xs">
                    {role.category || "Staff"}
                  </Badge>
                </div>
                <p className="text-xs text-[var(--platform-text-muted)] mt-1">
                  {role.description || "—"}
                </p>
                <div className="mt-2 text-xs text-[var(--platform-text-muted)]">
                  Permitted on:{" "}
                  {activeTypes
                    .filter((t) => (t.allowedRoles || []).includes(role.key))
                    .map((t) => t.name)
                    .join(", ") || "none"}
                </div>
              </div>
            ))}
          </div>
        </TabContent>
      </Tabs>

      <TenantTypeWizard
        open={wizardOpen}
        typeToEdit={typeToEdit}
        onClose={() => {
          setWizardOpen(false);
          setTypeToEdit(null);
        }}
        onSaved={() => refetch()}
      />

      <TypeImpactModal
        open={impactOpen}
        onOpenChange={setImpactOpen}
        tenantType={impactType}
        targetFeatures={impactType?.features || []}
        onConfirmSave={() => setImpactOpen(false)}
        confirmLabel="Close"
        saving={false}
      />

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="Archive tenant type?"
        description={
          archiveTarget
            ? `Archive “${archiveTarget.name}”? Active tenants on this type must be reassigned first.`
            : ""
        }
        confirmLabel={archiving ? "Archiving…" : "Archive"}
        onConfirm={confirmArchive}
        onClose={() => setArchiveTarget(null)}
      />
    </div>
  );
}
