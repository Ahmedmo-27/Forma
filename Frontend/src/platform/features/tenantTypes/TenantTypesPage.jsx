import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  apiGetTenantTypes,
  apiArchiveTenantType,
} from "../../lib/api/endpoints";
import {
  Button,
  Badge,
  Skeleton,
  EmptyState,
  Callout,
  platformToast,
} from "../../ui";
import { ConfirmDialog } from "../../shell/ConfirmDialog";
import TenantTypeWizard from "./TenantTypeWizard";
import { Plus, Archive } from "lucide-react";
import { formatCurrency } from "../../lib/utils/formatters";

export default function TenantTypesPage() {
  const [wizardOpen, setWizardOpen] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [archiving, setArchiving] = useState(false);

  const { data: types = [], isLoading, refetch } = useQuery({
    queryKey: ["platform", "tenant-types"],
    queryFn: () => apiGetTenantTypes().then((r) => r.data),
  });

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

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[var(--platform-text)]">Tenant types</h1>
          <p className="text-xs text-[var(--platform-text-muted)] mt-1">
            Fixed feature sets, roles, behavior, and 3/6/12 month prices. Gym and Academy are built-in.
          </p>
        </div>
        <Button onClick={() => setWizardOpen(true)}>
          <Plus className="w-4 h-4 mr-1" />
          New type
        </Button>
      </div>

      <Callout tone="info">
        Tenants no longer see Basic/Gold/Platinum. Billing is by period; platform ops see the type name.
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
          action={<Button onClick={() => setWizardOpen(true)}>Create type</Button>}
        />
      ) : (
        <div className="grid gap-3">
          {types.map((type) => (
            <div
              key={type._id || type.key}
              className="rounded-xl border border-[var(--platform-border)] bg-[var(--platform-surface)] p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold">{type.name}</h2>
                    <Badge>{type.key}</Badge>
                    {type.isBuiltIn ? <Badge tone="neutral">Built-in</Badge> : null}
                    {!type.isActive || type.visibility === "archived" ? (
                      <Badge tone="danger">Archived</Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-[var(--platform-text-muted)] mt-1">
                    {type.description || "No description"}
                  </p>
                  <div className="mt-2 text-xs text-[var(--platform-text-muted)]">
                    Roles: {(type.allowedRoles || []).join(", ") || "—"}
                  </div>
                  <div className="mt-1 text-xs text-[var(--platform-text-muted)]">
                    Behavior:{" "}
                    {[
                      type.behavior?.openGymDropIns && "open-gym",
                      type.behavior?.classDropIns && "class drop-ins",
                      type.behavior?.classesAndSchedule && "classes",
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
                {!type.isBuiltIn && type.visibility !== "archived" ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setArchiveTarget(type)}
                  >
                    <Archive className="w-4 h-4 mr-1" />
                    Archive
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <TenantTypeWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={() => refetch()}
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
        onCancel={() => setArchiveTarget(null)}
      />
    </div>
  );
}
