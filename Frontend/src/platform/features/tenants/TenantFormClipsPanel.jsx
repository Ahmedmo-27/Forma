import { useState } from "react";
import { Video } from "lucide-react";
import { apiUpdateTenantLifecycle } from "../../lib/api/endpoints";
import { Button, Input, Select, platformToast } from "../../ui";
import { usePermission } from "../../lib/auth/PermissionContext";

/**
 * How long this gym keeps members' form clips (videos for their PT coach). 7 days by default. Changing it also
 * covers clips already stored, because the cleanup job reads the setting when it runs.
 */
export default function TenantFormClipsPanel({ tenant, onSaved }) {
  const canEdit = usePermission("tenants.lifecycle");
  const id = String(tenant?.id || tenant?._id || "");
  const saved = tenant?.formClipDays === undefined ? 7 : tenant.formClipDays;
  const [mode, setMode] = useState(saved === null ? "keep" : "days");
  const [days, setDays] = useState(saved === null ? "7" : String(saved));
  const [busy, setBusy] = useState(false);

  const value = mode === "keep" ? null : Number(days);
  const valid = mode === "keep" || (Number.isInteger(value) && value >= 1 && value <= 365);
  const changed = value !== saved;

  const save = async () => {
    setBusy(true);
    try {
      await apiUpdateTenantLifecycle(id, {
        action: "set_form_clip_days",
        reason: value === null ? "Keep form clips until members delete them" : `Keep form clips for ${value} days`,
        formClipDays: value,
      });
      platformToast.success(value === null ? "Form clips are kept" : `Form clips are kept ${value} days`);
      onSaved?.();
    } catch (err) {
      platformToast.error(err.normalized?.message || err.response?.data?.message || err?.message || "Could not save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[var(--platform-radius-lg)] border border-[var(--platform-border)] bg-[var(--platform-surface)] p-5 space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-[var(--platform-text-primary)] flex items-center gap-2">
          <Video className="w-4 h-4" aria-hidden="true" />
          Form clips
        </h3>
        <p className="text-[11px] text-[var(--platform-text-muted)] mt-0.5 max-w-xl">
          Videos PT members send their coach from the app. They are stored in R2 and deleted after this many days
          (7 by default). A change also applies to clips already stored.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-56">
          <Select label="Keep clips" value={mode} onChange={(e) => setMode(e.target.value)} disabled={!canEdit || busy}>
            <option value="days">For a number of days</option>
            <option value="keep">Until the member deletes them</option>
          </Select>
        </div>
        {mode === "days" && (
          <div className="w-32">
            <Input
              label="Days (1-365)"
              type="number"
              min={1}
              max={365}
              value={days}
              onChange={(e) => setDays(e.target.value)}
              disabled={!canEdit || busy}
            />
          </div>
        )}
        <Button size="sm" onClick={save} disabled={!canEdit || busy || !valid || !changed}>
          Save
        </Button>
      </div>
    </div>
  );
}
