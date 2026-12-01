import { useState, useEffect } from "react";
import {
  Dialog,
  Button,
  Input,
  Select,
  Switch,
  Callout,
  platformToast,
} from "../../ui";
import { apiUpdateTenantType } from "../../lib/api/endpoints";
import { isNonNegativeNumber } from "../../lib/utils/validation";

const PERIOD_OPTIONS = [
  { value: 3, label: "3 months" },
  { value: 6, label: "6 months" },
  { value: 12, label: "1 year (12 months)" },
];

/**
 * Edit a period price on a TenantType template (does not touch per-tenant overrides).
 */
export default function CreatePriceModal({
  open,
  onOpenChange,
  priceToEdit = null,
  availableTypes = [],
  onSaved,
}) {
  const isEdit = Boolean(priceToEdit);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const [typeId, setTypeId] = useState("");
  const [periodMonths, setPeriodMonths] = useState(3);
  const [amount, setAmount] = useState(0);
  const [isActive, setIsActive] = useState(true);

  const originalAmount = priceToEdit?.amount ?? 0;

  useEffect(() => {
    if (priceToEdit) {
      setTypeId(priceToEdit.typeId || priceToEdit.tenantTypeId || "");
      setPeriodMonths(Number(priceToEdit.periodMonths) || 3);
      setAmount(priceToEdit.amount || 0);
      setIsActive(priceToEdit.isActive !== false);
    } else {
      if (availableTypes.length > 0) {
        setTypeId(availableTypes[0]._id);
      }
      setPeriodMonths(3);
      setAmount(0);
      setIsActive(true);
    }
    setError(null);
  }, [priceToEdit, availableTypes, open]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!typeId) {
      setError("Please select a tenant type");
      return;
    }
    if (!isNonNegativeNumber(amount)) {
      setError("Please provide a valid non-negative price amount");
      return;
    }
    if (![3, 6, 12].includes(Number(periodMonths))) {
      setError("Period must be 3, 6, or 12 months");
      return;
    }

    const type = availableTypes.find((t) => String(t._id) === String(typeId));
    if (!type) {
      setError("Tenant type not found");
      return;
    }

    setLoading(true);
    setError(null);

    const nextPrices = [3, 6, 12].map((period) => {
      const existing = (type.prices || []).find((p) => Number(p.periodMonths) === period);
      if (period === Number(periodMonths)) {
        return {
          periodMonths: period,
          amount: Number(amount),
          currency: "EGP",
          isActive,
        };
      }
      return {
        periodMonths: period,
        amount: Number(existing?.amount) || 0,
        currency: existing?.currency || "EGP",
        isActive: existing?.isActive !== false,
      };
    });

    try {
      await apiUpdateTenantType(typeId, { prices: nextPrices });
      platformToast.success(
        isEdit
          ? `Updated ${periodMonths}m price for ${type.name}`
          : `Saved ${periodMonths}m price for ${type.name}`
      );
      onSaved?.();
      onOpenChange(false);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to save type price");
    } finally {
      setLoading(false);
    }
  };

  const footer = (
    <div className="flex items-center justify-end gap-2.5">
      <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
        Cancel
      </Button>
      <Button type="button" variant="primary" loading={loading} onClick={handleSubmit}>
        {isEdit ? "Save price" : "Add price"}
      </Button>
    </div>
  );

  return (
    <Dialog
      isOpen={open}
      onClose={() => onOpenChange(false)}
      title={isEdit ? "Edit type period price" : "Set type period price"}
      description="Template prices live on the tenant type. Per-tenant overrides are set on the tenant detail page."
      footer={footer}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <Callout variant="danger">{error}</Callout>}
        {isEdit && Number(amount) !== Number(originalAmount) && (
          <Callout variant="warning">
            Changing a template price does not change existing tenant overrides.
          </Callout>
        )}

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
            Tenant type
          </label>
          <Select
            value={typeId}
            onChange={(e) => setTypeId(e.target.value)}
            disabled={isEdit}
          >
            {availableTypes.map((t) => (
              <option key={t._id} value={t._id}>{t.name} ({t.key})</option>
            ))}
          </Select>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
            Billing period
          </label>
          <Select
            value={String(periodMonths)}
            onChange={(e) => setPeriodMonths(Number(e.target.value))}
            disabled={isEdit}
          >
            {PERIOD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Select>
        </div>

        <Input
          label="Amount (EGP)"
          type="number"
          min="0"
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          required
        />

        <div className="flex items-center justify-between">
          <span className="text-sm">Active for sales</span>
          <Switch checked={isActive} onCheckedChange={setIsActive} />
        </div>
      </form>
    </Dialog>
  );
}
