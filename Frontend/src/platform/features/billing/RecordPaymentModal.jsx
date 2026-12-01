import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  Button,
  Input,
  Select,
  Callout,
  platformToast,
} from "../../ui";
import { apiRecordManualPayment, apiGetTenants, apiGetTenantTypes } from "../../lib/api/endpoints";
import { useQuery } from "@tanstack/react-query";

const KIND_OPTIONS = [
  { value: "full_period", label: "Full period payment" },
  { value: "deposit", label: "Deposit (partial, before period starts)" },
  { value: "deposit_settlement", label: "Deposit settlement (remaining balance)" },
];

const METHOD_OPTIONS = [
  { value: "visa", label: "Visa" },
  { value: "cash", label: "Cash" },
  { value: "instapay_bank_transfer", label: "Instapay/Bank Transfer" },
];

const PERIOD_OPTIONS = [
  { value: "3", label: "3 months" },
  { value: "6", label: "6 months" },
  { value: "12", label: "1 year" },
];

export default function RecordPaymentModal({ open, onOpenChange, onRecorded, presetTenantId = "" }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [tenantId, setTenantId] = useState("");
  const [typeKey, setTypeKey] = useState("gym");
  const [periodMonths, setPeriodMonths] = useState(3);
  const [paymentKind, setPaymentKind] = useState("deposit");
  const [method, setMethod] = useState("instapay_bank_transfer");
  const [inputMode, setInputMode] = useState("amount");
  const [amount, setAmount] = useState("");
  const [percent, setPercent] = useState("");
  const [notes, setNotes] = useState("");

  const { data: tenantsData } = useQuery({
    queryKey: ["platform", "tenants-select"],
    queryFn: () => apiGetTenants({ limit: 100 }).then((r) => r.data?.tenants || []),
    enabled: open,
  });
  const { data: typesData } = useQuery({
    queryKey: ["platform", "tenant-types-select"],
    queryFn: () => apiGetTenantTypes().then((r) => r.data || []),
    enabled: open,
  });

  const tenants = useMemo(() => tenantsData || [], [tenantsData]);
  const types = useMemo(
    () => (Array.isArray(typesData) ? typesData : []).filter((t) => t.isActive !== false && t.visibility !== "archived"),
    [typesData]
  );

  const selectedTenant = useMemo(
    () => tenants.find((t) => String(t._id || t.id) === String(tenantId)),
    [tenants, tenantId]
  );
  const selectedType = useMemo(
    () => types.find((t) => t.key === typeKey),
    [types, typeKey]
  );

  const templateAmount = useMemo(() => {
    const prices = selectedType?.prices || [];
    const match = prices.find((p) => Number(p.periodMonths) === Number(periodMonths) && p.isActive !== false);
    return match?.amount ?? null;
  }, [selectedType, periodMonths]);

  const overrideAmount = selectedTenant?.tenantType?.key === typeKey || selectedTenant?.plan?.key === typeKey
    ? selectedTenant?.billing?.priceOverride?.amount
    : null;
  // List API may not include billing.priceOverride; amountDue from detail is better when present.
  const suggestedAmount = overrideAmount ?? selectedTenant?.amountDue?.amount ?? templateAmount;

  useEffect(() => {
    if (!open) return;
    setTenantId(presetTenantId || "");
    setPeriodMonths(3);
    setPaymentKind("deposit");
    setMethod("instapay_bank_transfer");
    setInputMode("amount");
    setAmount("");
    setPercent("");
    setNotes("");
    setError(null);
    setTypeKey(types[0]?.key || "gym");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, presetTenantId]);

  useEffect(() => {
    if (!selectedTenant) return;
    const tenantTypeKey = selectedTenant.tenantType?.key || selectedTenant.plan?.key;
    if (tenantTypeKey && types.some((t) => t.key === tenantTypeKey)) {
      setTypeKey(tenantTypeKey);
    }
    if ([3, 6, 12].includes(Number(selectedTenant.periodMonths))) {
      setPeriodMonths(Number(selectedTenant.periodMonths));
    }
  }, [selectedTenant, types]);

  useEffect(() => {
    if (suggestedAmount != null && amount === "") {
      setAmount(String(suggestedAmount));
    }
    // only when tenant/type/period changes suggestion
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestedAmount, tenantId, typeKey, periodMonths]);

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    if (!tenantId) {
      setError("Select a gym");
      return;
    }
    if (!method) {
      setError("Select a payment method");
      return;
    }
    if (![3, 6, 12].includes(Number(periodMonths))) {
      setError("Billing period must be 3, 6, or 12 months");
      return;
    }
    if (paymentKind === "deposit" && inputMode === "percent") {
      if (!(Number(percent) > 0)) {
        setError("Deposit percent must be greater than zero");
        return;
      }
    } else if (paymentKind !== "deposit_settlement" || amount !== "") {
      if (!(Number(amount) > 0) && paymentKind !== "deposit_settlement") {
        setError("Amount must be greater than zero");
        return;
      }
    }

    setLoading(true);
    setError(null);
    try {
      const body = {
        tenantId,
        typeKey,
        planKey: typeKey,
        periodMonths: Number(periodMonths),
        paymentKind,
        method,
        notes: notes.trim() || undefined,
      };
      if (paymentKind === "deposit" && inputMode === "percent") {
        body.percentOfPlan = Number(percent);
      } else if (amount !== "") {
        body.amount = Number(amount);
      }
      await apiRecordManualPayment(body);
      platformToast.success("Payment recorded — confirm it in the inbox to apply");
      onRecorded?.();
      onOpenChange(false);
    } catch (err) {
      setError(err?.response?.data?.message || err.message || "Failed to record payment");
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
        Record payment
      </Button>
    </div>
  );

  return (
    <Dialog
      isOpen={open}
      onClose={() => onOpenChange(false)}
      title="Record manual payment"
      description="Create a deposit, settlement, or full-period payment proof for a tenant type and billing period."
      footer={footer}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <Callout variant="danger">{error}</Callout>}
        <Callout variant="info">
          Amount defaults to the tenant price override when set, otherwise the type template for the period.
          Deposits do not start the subscription until the remaining balance is settled.
        </Callout>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
            Gym
          </label>
          <Select value={tenantId} onChange={(e) => setTenantId(e.target.value)} required>
            <option value="">Select gym…</option>
            {tenants.map((t) => (
              <option key={t._id || t.id} value={t._id || t.id}>
                {t.name} (/{t.slug})
              </option>
            ))}
          </Select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
              Tenant type
            </label>
            <Select value={typeKey} onChange={(e) => setTypeKey(e.target.value)}>
              {types.map((t) => (
                <option key={t.key} value={t.key}>{t.name || t.key}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
              Payment kind
            </label>
            <Select value={paymentKind} onChange={(e) => setPaymentKind(e.target.value)}>
              {KIND_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
            Billing period
          </label>
          <Select value={String(periodMonths)} onChange={(e) => setPeriodMonths(Number(e.target.value))}>
            {PERIOD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Select>
          {suggestedAmount != null && (
            <p className="mt-1 text-[11px] text-[var(--platform-text-muted)]">
              Suggested: {suggestedAmount} EGP
              {overrideAmount != null ? " (tenant override)" : " (type template)"}
            </p>
          )}
        </div>

        {paymentKind === "deposit" && (
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant={inputMode === "amount" ? "primary" : "outline"}
              onClick={() => setInputMode("amount")}
            >
              Amount
            </Button>
            <Button
              type="button"
              size="sm"
              variant={inputMode === "percent" ? "primary" : "outline"}
              onClick={() => setInputMode("percent")}
            >
              Percent of type price
            </Button>
          </div>
        )}

        {paymentKind === "deposit" && inputMode === "percent" ? (
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
              Percent of period price
            </label>
            <Input
              type="number"
              min="0.01"
              max="100"
              step="0.01"
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
              required
            />
          </div>
        ) : (
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
              Amount (EGP){paymentKind === "deposit_settlement" ? " — leave blank for full remaining" : ""}
            </label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required={paymentKind !== "deposit_settlement"}
            />
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
            Payment method
          </label>
          <Select value={method} onChange={(e) => setMethod(e.target.value)} required>
            {METHOD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Select>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
            Notes
          </label>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
        </div>
      </form>
    </Dialog>
  );
}
