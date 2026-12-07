import { useState, useEffect } from "react";
import { Copy } from "lucide-react";
import { Dialog } from "../../ui/Dialog";
import { Button } from "../../ui/Button";
import { Input } from "../../ui/Input";
import { Select } from "../../ui/Select";
import { Checkbox } from "../../ui/Checkbox";
import { Callout } from "../../ui/Callout";
import { CopyChip } from "../../ui/CopyChip";
import { apiOnboardTenant, apiGetTenantTypes } from "../../lib/api/endpoints";
import { platformToast } from "../../ui/Toast";
import { isValidSlug, isValidEmail } from "../../lib/utils/validation";

const PERIOD_OPTIONS = [
  { value: "3", label: "3 months" },
  { value: "6", label: "6 months" },
  { value: "12", label: "1 year" },
];

export function OnboardTenantModal({ isOpen, onClose, onSuccess }) {
  const [loading, setLoading] = useState(false);
  const [types, setTypes] = useState([]);
  const [error, setError] = useState("");
  const [credentials, setCredentials] = useState(null);

  const [form, setForm] = useState({
    name: "",
    slug: "",
    ownerName: "",
    ownerEmail: "",
    ownerUsername: "",
    typeKey: "gym",
    periodMonths: 3,
    trialDays: 0,
    customPrice: "",
    currency: "EGP",
    showcase: false,
  });

  useEffect(() => {
    if (isOpen) {
      setCredentials(null);
      setError("");
      setForm({
        name: "",
        slug: "",
        ownerName: "",
        ownerEmail: "",
        ownerUsername: "",
        typeKey: "gym",
        periodMonths: 3,
        trialDays: 0,
        customPrice: "",
        currency: "EGP",
        showcase: false,
      });

      apiGetTenantTypes()
        .then((res) => {
          const list = (res.data || []).filter((t) => t.isActive !== false && t.visibility !== "archived");
          setTypes(list);
          setForm((prev) =>
            list.length && !list.some((t) => t.key === prev.typeKey)
              ? { ...prev, typeKey: list[0].key }
              : prev
          );
        })
        .catch(() => {});
    }
  }, [isOpen]);

  const handleNameChange = (name) => {
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    setForm((prev) => ({
      ...prev,
      name,
      slug: prev.slug === "" || prev.slug === prev.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") ? slug : prev.slug,
    }));
  };

  const selectedType = types.find((t) => t.key === form.typeKey);
  const templatePrice = (selectedType?.prices || []).find(
    (p) => Number(p.periodMonths) === Number(form.periodMonths) && p.isActive !== false
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    const nameTrim = form.name.trim();
    const slugTrim = form.slug.trim().toLowerCase();
    const emailTrim = form.ownerEmail.trim();

    if (!nameTrim || !slugTrim || !emailTrim) {
      setError("Please complete all required fields (Name, Slug, Owner Email).");
      return;
    }
    if (nameTrim.length > 120) {
      setError("Gym name must not exceed 120 characters.");
      return;
    }
    if (!isValidSlug(slugTrim)) {
      setError("Gym slug must be 2–50 characters and contain only lowercase letters, numbers, and dashes.");
      return;
    }
    if (!isValidEmail(emailTrim)) {
      setError("Please enter a valid owner email address.");
      return;
    }
    if (form.ownerName && form.ownerName.trim().length > 120) {
      setError("Owner name must not exceed 120 characters.");
      return;
    }

    const ownerUsername = form.ownerUsername.trim().toLowerCase();
    if (ownerUsername) {
      if (ownerUsername.length < 3 || ownerUsername.length > 30) {
        setError("Owner username must be 3–30 characters.");
        return;
      }
      if (!/^[a-z0-9._]+$/.test(ownerUsername)
        || ownerUsername.startsWith(".")
        || ownerUsername.endsWith(".")
        || ownerUsername.includes("..")) {
        setError("Owner username can only use letters, numbers, periods, and underscores.");
        return;
      }
    }

    const trial = form.trialDays === "" || form.trialDays == null ? 0 : Number(form.trialDays);
    if (isNaN(trial) || !Number.isInteger(trial) || trial < 0 || trial > 365) {
      setError("Trial duration must be a whole number of days between 0 and 365.");
      return;
    }

    const periodMonths = Number(form.periodMonths);
    if (![3, 6, 12].includes(periodMonths)) {
      setError("Billing period must be 3, 6, or 12 months.");
      return;
    }

    let priceOverride;
    if (form.customPrice !== "" && form.customPrice != null) {
      const amount = Number(form.customPrice);
      if (!Number.isFinite(amount) || amount < 0) {
        setError("Custom price must be a non-negative number.");
        return;
      }
      priceOverride = { amount, note: "Set during onboard" };
    }

    setLoading(true);
    setError("");

    try {
      const res = await apiOnboardTenant({
        name: nameTrim,
        slug: slugTrim,
        ownerEmail: emailTrim,
        ownerName: form.ownerName.trim(),
        ownerUsername: ownerUsername || undefined,
        typeKey: form.typeKey,
        periodMonths,
        trialDays: trial,
        priceOverride,
        purpose: form.showcase ? "showcase" : "customer",
      });

      platformToast.success(`Gym '${res.data.tenant.name}' successfully onboarded!`);
      setCredentials(res.data);
      onSuccess?.();
    } catch (err) {
      setError(err.message || "Failed to onboard gym tenant");
    } finally {
      setLoading(false);
    }
  };

  if (credentials) {
    return (
      <Dialog
        isOpen={isOpen}
        onClose={onClose}
        title="Gym Onboarded Successfully"
        description="The tenant workspace and initial owner account have been provisioned."
        size="md"
        footer={
          <Button variant="primary" onClick={onClose}>
            Done & View Subscribers
          </Button>
        }
      >
        <div className="space-y-4 text-left">
          <Callout variant="success" title="Tenant Workspace Provisioned">
            Gym workspace <strong>{credentials.tenant.name}</strong> (/{credentials.tenant.slug}) is now ready.
          </Callout>

          <div className="p-4 rounded-[var(--platform-radius-md)] bg-[var(--platform-surface-subtle)] border border-[var(--platform-border-subtle)] space-y-3">
            <div className="text-xs font-semibold text-[var(--platform-text-primary)]">
              Owner Credentials & Password Setup
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--platform-text-muted)]">Owner Name:</span>
                <span className="font-medium text-[var(--platform-text-primary)]">
                  {credentials.owner.name}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--platform-text-muted)]">Owner Email:</span>
                <CopyChip value={credentials.owner.email} />
              </div>
              {credentials.owner?.username && (
                <div className="flex items-center justify-between">
                  <span className="text-[var(--platform-text-muted)]">Username:</span>
                  <CopyChip value={credentials.owner.username} />
                </div>
              )}
              {credentials.invite?.inviteUrl && (
                <div className="space-y-1 pt-2 border-t border-[var(--platform-border-subtle)]">
                  <span className="text-[var(--platform-text-muted)] block">
                    Password Setup Invite URL (Valid for 72h):
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={`${window.location.origin}${credentials.invite.inviteUrl}`}
                      className="w-full h-7 px-2 text-[11px] platform-mono rounded-[var(--platform-radius-sm)] bg-[var(--platform-surface)] border border-[var(--platform-border-strong)] text-[var(--platform-text-primary)] select-all"
                    />
                    <Button
                      size="xs"
                      variant="outline"
                      leftIcon={Copy}
                      onClick={() => {
                        navigator.clipboard.writeText(
                          `${window.location.origin}${credentials.invite.inviteUrl}`
                        );
                        platformToast.success("Invite URL copied to clipboard");
                      }}
                    >
                      Copy
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Onboard New Gym Tenant"
      description="Create a new gym organization with its initial administrator, tenant type, and billing period."
      size="md"
      footer={
        <>
          <Button variant="ghost" disabled={loading} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={loading} onClick={handleSubmit}>
            Provision Tenant
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-left">
        {error && (
          <Callout variant="danger" onDismiss={() => setError("")}>
            {error}
          </Callout>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Gym Name"
            placeholder="e.g. Apex Performance"
            required
            value={form.name}
            onChange={(e) => handleNameChange(e.target.value)}
          />

          <Input
            label="Subdomain / Slug"
            placeholder="apex-performance"
            isMono
            required
            value={form.slug}
            onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().trim() })}
            helperText="Used for gym portal URL /:slug"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Owner Full Name"
            placeholder="e.g. John Doe"
            required
            value={form.ownerName}
            onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
          />

          <Input
            label="Owner Email Address"
            type="email"
            placeholder="owner@apexfitness.com"
            required
            value={form.ownerEmail}
            onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })}
          />
        </div>

        <Input
          label="Owner Username"
          placeholder="e.g. ahmed.hassan"
          isMono
          value={form.ownerUsername}
          onChange={(e) => setForm({
            ...form,
            ownerUsername: e.target.value.replace(/\s/g, "").toLowerCase(),
          })}
          helperText="Optional. Leave blank to auto-generate from the owner name."
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select
            label="Tenant type"
            value={form.typeKey}
            onChange={(e) => setForm({ ...form, typeKey: e.target.value })}
            options={
              types.length
                ? types.map((t) => ({ value: t.key, label: t.name }))
                : [
                    { value: "gym", label: "Gym" },
                    { value: "academy", label: "Academy" },
                  ]
            }
            helperText="Gym includes sessions; Academy is open-gym drop-ins with Owner/GM/Sales."
          />

          <Select
            label="Billing period"
            value={String(form.periodMonths)}
            onChange={(e) => setForm({ ...form, periodMonths: Number(e.target.value) })}
            options={PERIOD_OPTIONS}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Trial Period (Days)"
            type="number"
            min="0"
            value={form.trialDays}
            onChange={(e) => setForm({ ...form, trialDays: e.target.value })}
            helperText="Optional. 0 means no trial — billing period starts now."
          />

          <Input
            label="Custom price (optional)"
            type="number"
            min="0"
            placeholder={templatePrice ? String(templatePrice.amount) : "Type template"}
            value={form.customPrice}
            onChange={(e) => setForm({ ...form, customPrice: e.target.value })}
            helperText={
              templatePrice
                ? `Template: ${templatePrice.amount} ${templatePrice.currency || "EGP"} for ${form.periodMonths}m`
                : "Leave blank to use the type template price"
            }
          />
        </div>

        <Checkbox
          label="Showcase / test tenant"
          description="A test workspace for prospects. It starts on the theme and can change colors, the same as any gym."
          checked={form.showcase}
          onCheckedChange={(checked) => setForm((prev) => ({ ...prev, showcase: checked }))}
        />
      </form>
    </Dialog>
  );
}
