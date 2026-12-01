import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  apiCreateTenantType,
  apiGetFeatures,
  apiGetTenantTypeAccessCatalog,
} from "../../lib/api/endpoints";
import { Button, Input, Callout, platformToast } from "../../ui";

const STEPS = [
  "Name",
  "Features",
  "Roles",
  "Privileges",
  "Behavior",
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
  behavior: {
    openGymDropIns: true,
    classDropIns: false,
    classesAndSchedule: false,
  },
  prices: PERIODS.map((periodMonths) => ({
    periodMonths,
    amount: 0,
    isActive: true,
  })),
});

export default function TenantTypeWizard({ open, onClose, onCreated }) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [activeRole, setActiveRole] = useState("Owner");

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
    setForm(emptyForm());
    setActiveRole("Owner");
  }, [open]);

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

  async function submit() {
    if (!form.name.trim() || !form.key.trim()) {
      platformToast.error("Name and key are required");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        name: form.name.trim(),
        key: slugify(form.key),
        description: form.description.trim(),
      };
      const res = await apiCreateTenantType(payload);
      platformToast.success(`Created type ${res.data.name}`);
      onCreated?.(res.data);
      onClose?.();
    } catch (err) {
      platformToast.error(err?.response?.data?.message || "Could not create type");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-hidden rounded-xl bg-[var(--platform-surface)] border border-[var(--platform-border)] shadow-xl flex flex-col">
        <div className="px-5 py-4 border-b border-[var(--platform-border)] flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-[var(--platform-text)]">Create tenant type</div>
            <div className="text-xs text-[var(--platform-text-muted)] mt-0.5">
              Step {step + 1} of {STEPS.length}: {STEPS[step]}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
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
                    key: form.key && form.key !== slugify(form.name) ? form.key : slugify(name),
                  });
                }}
                placeholder="Academy"
              />
              <Input
                label="Key (slug)"
                value={form.key}
                onChange={(e) => update({ key: slugify(e.target.value) })}
                placeholder="academy"
              />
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(features || []).map((f) => (
                <label
                  key={f.key || f._id}
                  className="flex items-start gap-2 rounded-md border border-[var(--platform-border)] p-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={form.features.includes(f.key)}
                    onChange={() => toggleFeature(f.key)}
                  />
                  <span>
                    <span className="font-medium">{f.name || f.key}</span>
                    <span className="block text-[11px] text-[var(--platform-text-muted)]">{f.key}</span>
                  </span>
                </label>
              ))}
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
              <Callout tone="info">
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
                      <span className="block text-[10px] text-[var(--platform-text-muted)]">{p.key}</span>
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
                ["classDropIns", "Class drop-ins"],
                ["classesAndSchedule", "Classes & schedule"],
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

          {step === 6 && (
            <div className="space-y-2 text-sm">
              <div><strong>Name:</strong> {form.name} ({form.key})</div>
              <div><strong>Features:</strong> {form.features.length}</div>
              <div><strong>Roles:</strong> {form.allowedRoles.join(", ")}</div>
              <div>
                <strong>Behavior:</strong>{" "}
                {[
                  form.behavior.openGymDropIns && "open-gym",
                  form.behavior.classDropIns && "class drop-ins",
                  form.behavior.classesAndSchedule && "classes",
                ]
                  .filter(Boolean)
                  .join(", ") || "none"}
              </div>
              <div>
                <strong>Prices:</strong>{" "}
                {form.prices.map((p) => `${p.periodMonths}m=${p.amount}`).join(", ")}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-[var(--platform-border)] flex justify-between">
          <Button variant="ghost" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
            Back
          </Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>Next</Button>
          ) : (
            <Button onClick={submit} disabled={saving}>
              {saving ? "Creating…" : "Create type"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
