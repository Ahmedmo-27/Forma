import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  apiCreateTenantType,
  apiUpdateTenantType,
  apiGetFeatures,
  apiGetTenantTypeAccessCatalog,
} from "../../lib/api/endpoints";
import { Button, Input, Callout, platformToast } from "../../ui";
import TypeImpactModal from "./TypeImpactModal";
import EntitlementKindBadge from "../../components/EntitlementKindBadge";
import ModuleProgressHints from "../../components/ModuleProgressHints";
import { sortEntitlements } from "../../lib/entitlementMeta";

const STEPS = [
  "Name",
  "Features",
  "Roles",
  "Privileges",
  "Behavior",
  "Limits",
  "Prices",
  "Review",
];

const PERIODS = [3, 6, 12];

function slugify(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

const emptyForm = () => ({
  name: "",
  key: "",
  description: "",
  features: [],
  allowedRoles: ["Owner"],
  defaultRoleAccess: {},
  limits: {
    maxMembers: 500,
    maxStaff: 10,
    maxBranches: 1,
  },
  fairUseCaps: {
    storageGb: 25,
    whatsappMessagesMonthly: 2000,
  },
  behavior: {
    openGymDropIns: true,
    sessionDropIns: false,
    sessionsAndSchedule: false,
  },
  prices: PERIODS.map((periodMonths) => ({
    periodMonths,
    amount: 0,
    isActive: true,
  })),
});

function formFromType(type) {
  if (!type) return emptyForm();
  const priceMap = new Map((type.prices || []).map((p) => [p.periodMonths, p]));
  return {
    name: type.name || "",
    key: type.key || "",
    description: type.description || "",
    features: [...(type.features || [])],
    allowedRoles: type.allowedRoles?.length ? [...type.allowedRoles] : ["Owner"],
    defaultRoleAccess: { ...(type.defaultRoleAccess || {}) },
    limits: {
      maxMembers: type.limits?.maxMembers ?? 500,
      maxStaff: type.limits?.maxStaff ?? 10,
      maxBranches: type.limits?.maxBranches ?? 1,
    },
    fairUseCaps: {
      storageGb: type.fairUseCaps?.storageGb ?? 25,
      whatsappMessagesMonthly: type.fairUseCaps?.whatsappMessagesMonthly ?? 2000,
    },
    behavior: {
      openGymDropIns: Boolean(type.behavior?.openGymDropIns),
      sessionDropIns: Boolean(type.behavior?.sessionDropIns),
      sessionsAndSchedule: Boolean(type.behavior?.sessionsAndSchedule),
    },
    prices: PERIODS.map((periodMonths) => {
      const existing = priceMap.get(periodMonths);
      return {
        periodMonths,
        amount: existing?.amount ?? 0,
        isActive: existing?.isActive !== false,
      };
    }),
  };
}

export default function TenantTypeWizard({
  open,
  onClose,
  onSaved,
  typeToEdit = null,
}) {
  const isEdit = Boolean(typeToEdit);
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [activeRole, setActiveRole] = useState("Owner");
  const [impactOpen, setImpactOpen] = useState(false);

  const { data: features = [] } = useQuery({
    queryKey: ["platform", "features"],
    queryFn: () => apiGetFeatures().then((r) => r.data),
    enabled: open,
  });

  const { data: catalog } = useQuery({
    queryKey: ["platform", "tenant-types", "access-catalog"],
    queryFn: () => apiGetTenantTypeAccessCatalog().then((r) => r.data),
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setForm(formFromType(typeToEdit));
    setActiveRole("Owner");
    setImpactOpen(false);
  }, [open, typeToEdit]);

  const roles = catalog?.roles || [
    "Owner",
    "General Manager",
    "Sales",
    "Receptionist",
    "Coach",
    "Head Coach",
    "Accountant",
    "Sales Manager",
    "Retail",
  ];
  const privileges = catalog?.privileges || [];

  const privilegeByRole = useMemo(() => {
    const map = {};
    for (const role of form.allowedRoles) {
      map[role] = new Set(form.defaultRoleAccess[role] || []);
    }
    return map;
  }, [form.allowedRoles, form.defaultRoleAccess]);

  const sortedFeatures = useMemo(() => sortEntitlements(features || []), [features]);

  if (!open) return null;

  function update(partial) {
    setForm((prev) => ({ ...prev, ...partial }));
  }

  function toggleFeature(key) {
    setForm((prev) => {
      const has = prev.features.includes(key);
      return {
        ...prev,
        features: has ? prev.features.filter((k) => k !== key) : [...prev.features, key],
      };
    });
  }

  function enableFeatures(keys = []) {
    if (!keys.length) return;
    setForm((prev) => ({
      ...prev,
      features: [...new Set([...prev.features, ...keys])],
    }));
  }

  function toggleRole(role) {
    setForm((prev) => {
      const has = prev.allowedRoles.includes(role);
      if (role === "Owner" && has) return prev;
      const allowedRoles = has
        ? prev.allowedRoles.filter((r) => r !== role)
        : [...prev.allowedRoles, role];
      const defaultRoleAccess = { ...prev.defaultRoleAccess };
      if (has) delete defaultRoleAccess[role];
      return { ...prev, allowedRoles, defaultRoleAccess };
    });
  }

  function togglePrivilege(role, key) {
    setForm((prev) => {
      const current = new Set(prev.defaultRoleAccess[role] || []);
      if (current.has(key)) current.delete(key);
      else current.add(key);
      return {
        ...prev,
        defaultRoleAccess: {
          ...prev.defaultRoleAccess,
          [role]: [...current],
        },
      };
    });
  }

  function setPrice(periodMonths, amount) {
    setForm((prev) => ({
      ...prev,
      prices: prev.prices.map((p) =>
        p.periodMonths === periodMonths
          ? { ...p, amount: Number(amount) || 0, isActive: true }
          : p
      ),
    }));
  }

  function buildPayload() {
    return {
      name: form.name.trim(),
      description: form.description.trim(),
      features: form.features,
      allowedRoles: form.allowedRoles,
      defaultRoleAccess: form.defaultRoleAccess,
      limits: {
        maxMembers: Number(form.limits.maxMembers) || 0,
        maxStaff: Number(form.limits.maxStaff) || 0,
        maxBranches: Number(form.limits.maxBranches) || 1,
      },
      fairUseCaps: {
        storageGb: Number(form.fairUseCaps.storageGb) || 0,
        whatsappMessagesMonthly: Number(form.fairUseCaps.whatsappMessagesMonthly) || 0,
      },
      behavior: form.behavior,
      prices: form.prices,
      ...(isEdit ? {} : { key: slugify(form.key) }),
    };
  }

  async function persist() {
    if (!form.name.trim() || (!isEdit && !form.key.trim())) {
      platformToast.error("Name and key are required");
      return;
    }
    setSaving(true);
    try {
      const payload = buildPayload();
      if (isEdit) {
        const res = await apiUpdateTenantType(typeToEdit._id || typeToEdit.id, payload);
        platformToast.success(`Updated type ${res.data.name}`);
        onSaved?.(res.data);
      } else {
        const res = await apiCreateTenantType(payload);
        platformToast.success(`Created type ${res.data.name}`);
        onSaved?.(res.data);
      }
      setImpactOpen(false);
      onClose?.();
    } catch (err) {
      platformToast.error(
        err?.response?.data?.message || `Could not ${isEdit ? "update" : "create"} type`
      );
    } finally {
      setSaving(false);
    }
  }

  function submit() {
    if (!form.name.trim() || (!isEdit && !form.key.trim())) {
      platformToast.error("Name and key are required");
      return;
    }
    if (isEdit) {
      setImpactOpen(true);
      return;
    }
    persist();
  }

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-3xl max-h-[90vh] overflow-hidden rounded-xl bg-[var(--platform-surface)] border border-[var(--platform-border)] shadow-xl flex flex-col">
          <div className="px-5 py-4 border-b border-[var(--platform-border)] flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-[var(--platform-text)]">
                {isEdit ? "Edit tenant type" : "Create tenant type"}
              </div>
              <div className="text-xs text-[var(--platform-text-muted)] mt-0.5">
                Step {step + 1} of {STEPS.length}: {STEPS[step]}
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>

          <div className="px-5 py-3 border-b border-[var(--platform-border)] flex flex-wrap gap-2">
            {STEPS.map((label, i) => (
              <button
                key={label}
                type="button"
                onClick={() => setStep(i)}
                className={`text-[11px] px-2.5 py-1 rounded-full border ${
                  i === step
                    ? "bg-[var(--platform-accent)] text-white border-transparent"
                    : "border-[var(--platform-border)] text-[var(--platform-text-muted)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {step === 0 && (
              <>
                <Input
                  label="Display name"
                  value={form.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    update({
                      name,
                      key:
                        isEdit || (form.key && form.key !== slugify(form.name))
                          ? form.key
                          : slugify(name),
                    });
                  }}
                  placeholder="Academy"
                />
                <Input
                  label="Key (slug)"
                  value={form.key}
                  onChange={(e) => update({ key: slugify(e.target.value) })}
                  placeholder="academy"
                  disabled={isEdit}
                />
                {isEdit ? (
                  <Callout variant="info">Type key cannot change after creation.</Callout>
                ) : null}
                <label className="block text-xs text-[var(--platform-text-muted)]">
                  Description
                  <textarea
                    className="mt-1 w-full rounded-md border border-[var(--platform-border)] bg-transparent px-3 py-2 text-sm"
                    rows={3}
                    value={form.description}
                    onChange={(e) => update({ description: e.target.value })}
                  />
                </label>
              </>
            )}

            {step === 1 && (
              <div className="space-y-3">
                <Callout variant="info" className="text-xs">
                  Toggle any capability for this tenant type.{" "}
                  <strong>Whole module</strong> opens an entire product surface (e.g. Bar &amp; Shop).{" "}
                  <strong>Feature</strong> opens a single capability (e.g. transfer a member to sales).
                </Callout>
                <ModuleProgressHints
                  features={sortedFeatures}
                  enabledKeys={form.features}
                  onEnableKeys={enableFeatures}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {sortedFeatures.map((f) => (
                    <label
                      key={f.key || f._id}
                      className="flex items-start gap-2 rounded-md border border-[var(--platform-border)] p-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={form.features.includes(f.key)}
                        onChange={() => toggleFeature(f.key)}
                      />
                      <span className="min-w-0 space-y-1">
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium">{f.name || f.key}</span>
                          <EntitlementKindBadge feature={f} />
                        </span>
                        <span className="block text-[11px] text-[var(--platform-text-muted)]">
                          {f.key}
                          {f.moduleGroupName ? ` · ${f.moduleGroupName}` : ""}
                        </span>
                        {Array.isArray(f.pages) && f.pages.length > 0 ? (
                          <span className="block text-[10px] text-[var(--platform-text-muted)] line-clamp-2">
                            Controls: {f.pages.join(", ")}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {roles.map((role) => (
                  <label
                    key={role}
                    className="flex items-center gap-2 rounded-md border border-[var(--platform-border)] p-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={form.allowedRoles.includes(role)}
                      disabled={role === "Owner"}
                      onChange={() => toggleRole(role)}
                    />
                    {role}
                  </label>
                ))}
              </div>
            )}

            {step === 3 && (
              <>
                <div className="flex flex-wrap gap-2">
                  {form.allowedRoles.map((role) => (
                    <button
                      key={role}
                      type="button"
                      className={`text-xs px-2.5 py-1 rounded-full border ${
                        activeRole === role
                          ? "bg-[var(--platform-accent)] text-white border-transparent"
                          : "border-[var(--platform-border)]"
                      }`}
                      onClick={() => setActiveRole(role)}
                    >
                      {role}
                    </button>
                  ))}
                </div>
                <Callout variant="info">
                  Toggle privileges for {activeRole}. These seed Tenant.roleAccess on onboard.
                </Callout>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto">
                  {privileges.map((p) => (
                    <label
                      key={p.key}
                      className="flex items-start gap-2 rounded-md border border-[var(--platform-border)] p-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={privilegeByRole[activeRole]?.has(p.key) || false}
                        onChange={() => togglePrivilege(activeRole, p.key)}
                      />
                      <span>
                        <span className="font-medium">{p.label}</span>
                        <span className="block text-[10px] text-[var(--platform-text-muted)]">
                          {p.key}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </>
            )}

            {step === 4 && (
              <div className="space-y-3">
                {[
                  ["openGymDropIns", "Open-gym drop-ins"],
                  ["sessionDropIns", "Session drop-ins"],
                  ["sessionsAndSchedule", "Sessions & schedule"],
                ].map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={Boolean(form.behavior[key])}
                      onChange={(e) =>
                        update({
                          behavior: { ...form.behavior, [key]: e.target.checked },
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            )}

            {step === 5 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Input
                    label="Max members"
                    type="number"
                    min={0}
                    value={form.limits.maxMembers}
                    onChange={(e) =>
                      update({
                        limits: { ...form.limits, maxMembers: e.target.value },
                      })
                    }
                  />
                  <Input
                    label="Max staff"
                    type="number"
                    min={0}
                    value={form.limits.maxStaff}
                    onChange={(e) =>
                      update({
                        limits: { ...form.limits, maxStaff: e.target.value },
                      })
                    }
                  />
                  <Input
                    label="Max branches"
                    type="number"
                    min={1}
                    value={form.limits.maxBranches}
                    onChange={(e) =>
                      update({
                        limits: { ...form.limits, maxBranches: e.target.value },
                      })
                    }
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Storage (GB)"
                    type="number"
                    min={0}
                    value={form.fairUseCaps.storageGb}
                    onChange={(e) =>
                      update({
                        fairUseCaps: {
                          ...form.fairUseCaps,
                          storageGb: e.target.value,
                        },
                      })
                    }
                  />
                  <Input
                    label="WhatsApp msgs / month"
                    type="number"
                    min={0}
                    value={form.fairUseCaps.whatsappMessagesMonthly}
                    onChange={(e) =>
                      update({
                        fairUseCaps: {
                          ...form.fairUseCaps,
                          whatsappMessagesMonthly: e.target.value,
                        },
                      })
                    }
                  />
                </div>
              </div>
            )}

            {step === 6 && (
              <div className="space-y-3">
                {PERIODS.map((periodMonths) => {
                  const price = form.prices.find((p) => p.periodMonths === periodMonths);
                  return (
                    <Input
                      key={periodMonths}
                      label={`${periodMonths === 12 ? "12 months (1 year)" : `${periodMonths} months`} — EGP`}
                      type="number"
                      min={0}
                      value={price?.amount ?? 0}
                      onChange={(e) => setPrice(periodMonths, e.target.value)}
                    />
                  );
                })}
              </div>
            )}

            {step === 7 && (
              <div className="space-y-2 text-sm">
                <div>
                  <strong>Name:</strong> {form.name} ({form.key})
                </div>
                <div>
                  <strong>Features:</strong> {form.features.length}
                </div>
                <div>
                  <strong>Roles:</strong> {form.allowedRoles.join(", ")}
                </div>
                <div>
                  <strong>Limits:</strong> {form.limits.maxMembers} members /{" "}
                  {form.limits.maxStaff} staff / {form.limits.maxBranches} branches
                </div>
                <div>
                  <strong>Fair use:</strong> {form.fairUseCaps.storageGb} GB /{" "}
                  {form.fairUseCaps.whatsappMessagesMonthly} WA msgs
                </div>
                <div>
                  <strong>Behavior:</strong>{" "}
                  {[
                    form.behavior.openGymDropIns && "open-gym",
                    form.behavior.sessionDropIns && "session drop-ins",
                    form.behavior.sessionsAndSchedule && "sessions",
                  ]
                    .filter(Boolean)
                    .join(", ") || "none"}
                </div>
                <div>
                  <strong>Prices:</strong>{" "}
                  {form.prices.map((p) => `${p.periodMonths}m=${p.amount}`).join(", ")}
                </div>
                {isEdit ? (
                  <Callout variant="warning">
                    Saving updates type defaults for all live tenants of this type (except
                    snapshot / override protected). You will confirm impact next.
                  </Callout>
                ) : null}
              </div>
            )}
          </div>

          <div className="px-5 py-4 border-t border-[var(--platform-border)] flex justify-between">
            <Button
              variant="ghost"
              disabled={step === 0}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
            >
              Back
            </Button>
            {step < STEPS.length - 1 ? (
              <Button onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>
                Next
              </Button>
            ) : (
              <Button onClick={submit} disabled={saving}>
                {saving
                  ? isEdit
                    ? "Saving…"
                    : "Creating…"
                  : isEdit
                    ? "Review impact & save"
                    : "Create type"}
              </Button>
            )}
          </div>
        </div>
      </div>

      {isEdit ? (
        <TypeImpactModal
          open={impactOpen}
          onOpenChange={setImpactOpen}
          tenantType={typeToEdit}
          targetFeatures={form.features}
          onConfirmSave={persist}
          saving={saving}
        />
      ) : null}
    </>
  );
}
