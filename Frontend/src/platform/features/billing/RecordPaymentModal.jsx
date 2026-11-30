import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  Button,
  Input,
  Select,
  Callout,
  platformToast,
} from "../../ui";
import { apiRecordManualPayment, apiGetTenants, apiGetPlans } from "../../lib/api/endpoints";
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

export default function RecordPaymentModal({ open, onOpenChange, onRecorded, presetTenantId = "" }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [tenantId, setTenantId] = useState("");
  const [planKey, setPlanKey] = useState("basic");
  const [cycle, setCycle] = useState("monthly");
  const [intervalCount, setIntervalCount] = useState(1);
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
  const { data: plansData } = useQuery({
    queryKey: ["platform", "plans-select"],
    queryFn: () => apiGetPlans().then((r) => r.data || []),
    enabled: open,
  });

  const tenants = useMemo(() => tenantsData || [], [tenantsData]);
  const plans = useMemo(() => (Array.isArray(plansData) ? plansData : []), [plansData]);

  useEffect(() => {
    if (!open) return;
    setTenantId(presetTenantId || "");
    setCycle("monthly");
    setIntervalCount(1);
    setPaymentKind("deposit");
    setMethod("instapay_bank_transfer");
    setInputMode("amount");
    setAmount("");
    setPercent("");
    setNotes("");
    setError(null);
    setPlanKey(plans[0]?.key || "basic");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, presetTenantId]);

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
        planKey,
        cycle,
        intervalCount: Number(intervalCount) || 1,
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
      description="Create a deposit, settlement, or full-period payment proof. Confirm in the inbox to apply it."
      footer={footer}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <Callout variant="danger">{error}</Callout>}
        <Callout variant="info">
          Deposits do not start the subscription period until the remaining balance is settled.
          Zero deposit is not allowed.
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
              Plan
            </label>
            <Select value={planKey} onChange={(e) => setPlanKey(e.target.value)}>
              {plans.map((p) => (
                <option key={p.key} value={p.key}>{p.name || p.key}</option>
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

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
              Cycle
            </label>
            <Select value={cycle} onChange={(e) => setCycle(e.target.value)}>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </Select>
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
              Interval count
            </label>
            <Input
              type="number"
              min="1"
              value={intervalCount}
              onChange={(e) => setIntervalCount(e.target.value)}
            />
          </div>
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
              Percent of plan
            </Button>
          </div>
        )}

        {paymentKind === "deposit" && inputMode === "percent" ? (
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--platform-text-muted)] mb-1.5">
              Percent of plan price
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
