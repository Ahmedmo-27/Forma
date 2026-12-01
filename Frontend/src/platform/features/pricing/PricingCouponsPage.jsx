import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  apiGetTenantTypes,
  apiUpdateTenantType,
  apiGetCoupons,
} from "../../lib/api/endpoints";
import {
  Button,
  Badge,
  Tabs,
  TabsList,
  TabTrigger,
  TabContent,
  CopyChip,
  Skeleton,
  EmptyState,
  Pagination,
  platformToast,
} from "../../ui";
import CreatePriceModal from "./CreatePriceModal";
import CreateCouponModal from "./CreateCouponModal";
import {
  Tag,
  DollarSign,
  Ticket,
  Plus,
  Percent,
  CheckCircle2,
  XCircle,
  Edit2,
} from "lucide-react";
import { formatCurrency, formatDate } from "../../lib/utils/formatters";

function flattenTypePrices(types) {
  const rows = [];
  for (const type of types || []) {
    for (const price of type.prices || []) {
      rows.push({
        id: `${type._id}-${price.periodMonths}`,
        typeId: type._id,
        typeKey: type.key,
        typeName: type.name,
        periodMonths: Number(price.periodMonths),
        amount: price.amount,
        currency: price.currency || "EGP",
        isActive: price.isActive !== false,
        type,
      });
    }
  }
  return rows.sort((a, b) => a.typeName.localeCompare(b.typeName) || a.periodMonths - b.periodMonths);
}

export default function PricingCouponsPage() {
  const [activeTab, setActiveTab] = useState("prices");

  // Modals state
  const [priceModalOpen, setPriceModalOpen] = useState(false);
  const [priceToEdit, setPriceToEdit] = useState(null);

  const [couponModalOpen, setCouponModalOpen] = useState(false);
  const [couponPage, setCouponPage] = useState(1);

  // Queries
  const {
    data: typesData,
    isLoading: pricesLoading,
    refetch: refetchPrices,
  } = useQuery({
    queryKey: ["platform", "tenant-types"],
    queryFn: () => apiGetTenantTypes().then((r) => r.data),
  });

  const {
    data: couponsData,
    isLoading: couponsLoading,
    refetch: refetchCoupons,
  } = useQuery({
    queryKey: ["platform", "coupons", couponPage],
    queryFn: () => apiGetCoupons({ page: couponPage, limit: 15 }).then((r) => r.data),
  });

  const types = (typesData || []).filter((t) => t.visibility !== "archived");
  const prices = flattenTypePrices(types);
  const coupons = Array.isArray(couponsData) ? couponsData : couponsData?.coupons || [];
  const couponsPagination = couponsData?.pagination || {
    total: coupons.length,
    page: 1,
    limit: 15,
    totalPages: 1,
  };

  const handleToggleSales = async (row) => {
    try {
      const nextPrices = [3, 6, 12].map((period) => {
        const existing = (row.type.prices || []).find((p) => Number(p.periodMonths) === period);
        if (period === row.periodMonths) {
          return {
            periodMonths: period,
            amount: Number(existing?.amount) || Number(row.amount) || 0,
            currency: "EGP",
            isActive: !row.isActive,
          };
        }
        return {
          periodMonths: period,
          amount: Number(existing?.amount) || 0,
          currency: existing?.currency || "EGP",
          isActive: existing?.isActive !== false,
        };
      });
      await apiUpdateTenantType(row.typeId, { prices: nextPrices });
      platformToast.success(row.isActive ? "Period price closed for sales" : "Period price opened for sales");
      refetchPrices();
    } catch (err) {
      platformToast.error(err?.response?.data?.message || err?.message || "Failed to toggle sales status");
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--platform-text-primary)]">
              Type prices & coupons
            </h1>
            <Badge variant="neutral" size="sm" className="font-mono">
              3 / 6 / 12 months
            </Badge>
          </div>
          <p className="text-xs text-[var(--platform-text-muted)] mt-1">
            Template prices on tenant types (Gym, Academy, custom). Per-tenant overrides stay on the tenant.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCouponModalOpen(true)}
          >
            <Ticket className="w-4 h-4 mr-1.5" />
            Issue Coupon
          </Button>

          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setPriceToEdit(null);
              setPriceModalOpen(true);
            }}
          >
            <Plus className="w-4 h-4 mr-1.5" />
            Edit type price
          </Button>
        </div>
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="p-3 sm:p-4 rounded-lg bg-[var(--platform-surface-raised)] border border-[var(--platform-border-subtle)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)] mb-1">
            <span>Price Tiers</span>
            <DollarSign className="w-4 h-4 text-[var(--platform-accent)]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[var(--platform-text-primary)]">
            {prices.length}
          </div>
          <span className="text-[11px] text-[var(--platform-text-muted)]">
            {prices.filter((p) => p.isActive).length} currently open for sale
          </span>
        </div>

        <div className="p-4 rounded-lg bg-[var(--platform-surface-raised)] border border-[var(--platform-border-subtle)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)] mb-1">
            <span>Active Coupons</span>
            <Tag className="w-4 h-4 text-[var(--platform-success)]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[var(--platform-text-primary)]">
            {coupons.filter((c) => c.isActive).length}
          </div>
          <span className="text-[11px] text-[var(--platform-text-muted)]">
            {coupons.length} total codes issued
          </span>
        </div>

        <div className="p-4 rounded-lg bg-[var(--platform-surface-raised)] border border-[var(--platform-border-subtle)]">
          <div className="flex items-center justify-between text-xs text-[var(--platform-text-muted)] mb-1">
            <span>Total Redemptions</span>
            <Percent className="w-4 h-4 text-[var(--platform-warning)]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[var(--platform-text-primary)]">
            {coupons.reduce((acc, c) => acc + (c.timesRedeemed || 0), 0)}
          </div>
          <span className="text-[11px] text-[var(--platform-text-muted)]">Claimed across gyms</span>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onChange={setActiveTab}>
        <TabsList>
          <TabTrigger value="prices">
            Type period prices ({prices.length})
          </TabTrigger>
          <TabTrigger value="coupons">
            Promotional Coupons ({couponsPagination.total || coupons.length})
          </TabTrigger>
        </TabsList>

        {/* Tab 1: Prices */}
        <TabContent value="prices" className="space-y-4 mt-4">
          {pricesLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full rounded-lg" />
              ))}
            </div>
          ) : prices.length === 0 ? (
            <EmptyState
              icon={DollarSign}
              title="No type prices yet"
              description="Seed Gym and Academy types, or set 3/6/12 month template prices here."
              action={
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setPriceModalOpen(true)}
                >
                  Edit type price
                </Button>
              }
            />
          ) : (
            <div className="rounded-lg border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-raised)] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--platform-border-subtle)] bg-[var(--platform-canvas)] text-[var(--platform-text-muted)] font-semibold uppercase tracking-wider text-[11px]">
                    <th className="py-3 px-4">Tenant type</th>
                    <th className="py-3 px-4">Period</th>
                    <th className="py-3 px-4">Amount</th>
                    <th className="py-3 px-4 text-center">Sales Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--platform-border-subtle)]">
                  {prices.map((p) => {
                    return (
                      <tr
                        key={p.id}
                        className="hover:bg-[var(--platform-surface-hover)] transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="font-medium text-[var(--platform-text-primary)]">
                            {p.typeName}
                          </div>
                          <div className="mt-0.5">
                            <CopyChip text={p.typeKey} />
                          </div>
                        </td>

                        <td className="py-3 px-4">
                          <Badge
                            variant={p.periodMonths === 12 ? "success" : "neutral"}
                            size="xs"
                          >
                            {p.periodMonths === 12 ? "1 year" : `${p.periodMonths} months`}
                          </Badge>
                        </td>

                        <td className="py-3 px-4">
                          <span className="font-mono font-semibold text-sm text-[var(--platform-text-primary)]">
                            {formatCurrency(p.amount)}
                          </span>
                        </td>

                        <td className="py-3 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleSales(p)}
                            aria-label={p.isActive ? "Close sales for period price" : "Open sales for period price"}
                            className={`inline-flex items-center gap-1 min-h-8 px-3 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                              p.isActive
                                ? "bg-[var(--platform-success-surface)] text-[var(--platform-success)] border border-[var(--platform-success-border)]"
                                : "bg-[var(--platform-neutral-surface)] text-[var(--platform-text-muted)] border border-[var(--platform-border-subtle)]"
                            }`}
                          >
                            {p.isActive ? (
                              <>
                                <CheckCircle2 className="w-3 h-3" />
                                Sales Open
                              </>
                            ) : (
                              <>
                                <XCircle className="w-3 h-3" />
                                Sales Closed
                              </>
                            )}
                          </button>
                        </td>

                        <td className="py-3 px-4 text-right">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setPriceToEdit(p);
                              setPriceModalOpen(true);
                            }}
                          >
                            <Edit2 className="w-3 h-3 mr-1" />
                            Edit
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </TabContent>

        {/* Tab 2: Coupons */}
        <TabContent value="coupons" className="space-y-4 mt-4">
          {couponsLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full rounded-lg" />
              ))}
            </div>
          ) : coupons.length === 0 ? (
            <EmptyState
              icon={Ticket}
              title="No promotional coupons found"
              description="Generate percentage or fixed discounts to incentivize gym subscribers."
              action={
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setCouponModalOpen(true)}
                >
                  Issue Coupon
                </Button>
              }
            />
          ) : (
            <div className="rounded-lg border border-[var(--platform-border-subtle)] bg-[var(--platform-surface-raised)] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--platform-border-subtle)] bg-[var(--platform-canvas)] text-[var(--platform-text-muted)] font-semibold uppercase tracking-wider text-[11px]">
                    <th className="py-3 px-4">Coupon Code</th>
                    <th className="py-3 px-4">Discount</th>
                    <th className="py-3 px-4">Applies To</th>
                    <th className="py-3 px-4">Redemptions</th>
                    <th className="py-3 px-4">Expiration</th>
                    <th className="py-3 px-4 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--platform-border-subtle)]">
                  {coupons.map((c) => {
                    const isExpired =
                      c.expiresAt && new Date(c.expiresAt) < new Date();
                    return (
                      <tr
                        key={c._id}
                        className="hover:bg-[var(--platform-surface-hover)] transition-colors"
                      >
                        <td className="py-3 px-4 font-mono">
                          <CopyChip text={c.code} />
                        </td>

                        <td className="py-3 px-4">
                          <span className="font-semibold text-sm text-[var(--platform-success)]">
                            {c.type === "percentage"
                              ? `${c.discountValue}% OFF`
                              : `-${formatCurrency(c.discountValue)}`}
                          </span>
                        </td>

                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-1">
                            {c.appliesTo?.cycles?.map((cy) => (
                              <Badge key={cy} variant="neutral" size="xs">
                                {cy}
                              </Badge>
                            ))}
                            {c.appliesTo?.planKeys?.map((pk) => (
                              <Badge key={pk} variant="info" size="xs" className="font-mono">
                                {pk}
                              </Badge>
                            ))}
                            {(!c.appliesTo?.planKeys || c.appliesTo.planKeys.length === 0) && (
                              <span className="text-[11px] text-[var(--platform-text-muted)]">
                                All tiers
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-4 font-mono text-[11px]">
                          {c.timesRedeemed || 0} /{" "}
                          {c.maxRedemptions != null ? c.maxRedemptions : "∞"}
                        </td>

                        <td className="py-3 px-4 text-[11px]">
                          {c.expiresAt ? (
                            <span
                              className={
                                isExpired
                                  ? "text-[var(--platform-danger)] font-medium"
                                  : "text-[var(--platform-text-secondary)]"
                              }
                            >
                              {formatDate(c.expiresAt)}
                            </span>
                          ) : (
                            <span className="text-[var(--platform-text-muted)]">Never</span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-center">
                          <Badge
                            variant={
                              !c.isActive || isExpired
                                ? "danger"
                                : "success"
                            }
                            size="xs"
                          >
                            {!c.isActive ? "Disabled" : isExpired ? "Expired" : "Active"}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {couponsPagination.totalPages > 1 && (
            <div className="flex justify-end pt-2">
              <Pagination
                page={couponsPagination.page}
                total={couponsPagination.total}
                limit={couponsPagination.limit || 15}
                totalPages={couponsPagination.totalPages}
                onPageChange={setCouponPage}
              />
            </div>
          )}
        </TabContent>
      </Tabs>

      {/* Modals */}
      <CreatePriceModal
        open={priceModalOpen}
        onOpenChange={setPriceModalOpen}
        priceToEdit={priceToEdit}
        availableTypes={types}
        onSaved={refetchPrices}
      />

      <CreateCouponModal
        open={couponModalOpen}
        onOpenChange={setCouponModalOpen}
        availablePlans={types}
        onSaved={refetchCoupons}
      />
    </div>
  );
}
