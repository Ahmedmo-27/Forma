/**
 * Member deposit / installment payment-plan helpers.
 * Sales/Receptionist deposit & installment assignment goes through package-exception
 * requests (Owner / GM / Sales Manager / Accountant approve).
 */

const {
    normalizePaymentMethod,
    PAYMENT_METHOD_OTHER,
} = require("../../constants/paymentMethods");

const DAY_MS = 24 * 60 * 60 * 1000;
const SUM_TOLERANCE = 0.02; // EGP / percent float slack

function roundMoney(value) {
    return Math.round(Number(value) * 100) / 100;
}

function roundPercent(value) {
    return Math.round(Number(value) * 100) / 100;
}

/** Treat missing paymentPlan as legacy full payment (settled). */
function effectivePaymentPlan(subscription) {
    if (!subscription?.paymentPlan) {
        return {
            mode: "full",
            status: "settled",
            listPrice: null,
            amountPaidTotal: Number(subscription?.pricePaid) || 0,
            balanceDue: 0,
        };
    }
    return subscription.paymentPlan;
}

function resolveSettleBy({ settleBy, settleByMode, periodDays, from = new Date() }) {
    if (settleBy) {
        const date = new Date(settleBy);
        if (Number.isNaN(date.getTime())) {
            const error = new Error("Invalid settle-by date");
            error.statusCode = 400;
            error.code = "INVALID_SETTLE_BY";
            throw error;
        }
        return { settleBy: date, settleByMode: "date", periodDays: null };
    }
    if (settleByMode === "period_days" || periodDays) {
        const days = Math.max(1, Math.floor(Number(periodDays) || 0));
        if (!days) {
            const error = new Error("periodDays is required when settleByMode is period_days");
            error.statusCode = 400;
            error.code = "INVALID_SETTLE_BY";
            throw error;
        }
        return {
            settleBy: new Date(from.getTime() + days * DAY_MS),
            settleByMode: "period_days",
            periodDays: days,
        };
    }
    const error = new Error("Deposit requires settleBy date or periodDays");
    error.statusCode = 400;
    error.code = "SETTLE_BY_REQUIRED";
    throw error;
}

function clampDayOfMonth(day) {
    const n = Math.floor(Number(day) || 1);
    return Math.min(28, Math.max(1, n));
}

/** Next calendar date on/after `from` that falls on dayOfMonth (1–28). */
function nextFixedDayOnOrAfter(from, dayOfMonth) {
    const day = clampDayOfMonth(dayOfMonth);
    const d = new Date(from);
    d.setHours(12, 0, 0, 0);
    if (d.getDate() <= day) {
        d.setDate(day);
        return d;
    }
    d.setMonth(d.getMonth() + 1, day);
    return d;
}

function addMonthsClamped(date, months, dayOfMonth) {
    const d = new Date(date);
    const day = clampDayOfMonth(dayOfMonth ?? d.getDate());
    d.setMonth(d.getMonth() + months, 1);
    d.setDate(day);
    d.setHours(12, 0, 0, 0);
    return d;
}

/**
 * Normalize installment row specs into agreed amounts that sum to listPrice.
 * Each row may provide amount and/or percent; remaining rows share leftover equally when blank.
 */
function normalizeInstallmentSpecs({ listPrice, rows }) {
    const price = roundMoney(listPrice);
    if (!(price > 0)) {
        const error = new Error("listPrice must be greater than zero for installments");
        error.statusCode = 400;
        error.code = "LIST_PRICE_REQUIRED";
        throw error;
    }
    if (!Array.isArray(rows) || rows.length < 2) {
        const error = new Error("Installments require at least 2 rows");
        error.statusCode = 400;
        error.code = "INSTALLMENT_COUNT";
        throw error;
    }
    if (rows.length > 24) {
        const error = new Error("Installments cannot exceed 24 rows");
        error.statusCode = 400;
        error.code = "INSTALLMENT_COUNT";
        throw error;
    }

    const specs = rows.map((row, i) => {
        const amount = row?.agreedAmount != null && row.agreedAmount !== ""
            ? Number(row.agreedAmount)
            : null;
        const percent = row?.agreedPercent != null && row.agreedPercent !== ""
            ? Number(row.agreedPercent)
            : null;
        let resolvedAmount = null;
        let resolvedPercent = null;
        if (Number.isFinite(amount) && amount >= 0 && Number.isFinite(percent) && percent >= 0) {
            resolvedAmount = roundMoney(amount);
            resolvedPercent = roundPercent(percent);
        } else if (Number.isFinite(amount) && amount >= 0) {
            resolvedAmount = roundMoney(amount);
            resolvedPercent = price > 0 ? roundPercent((resolvedAmount / price) * 100) : 0;
        } else if (Number.isFinite(percent) && percent >= 0) {
            resolvedPercent = roundPercent(percent);
            resolvedAmount = roundMoney((price * resolvedPercent) / 100);
        }
        return {
            index: i + 1,
            agreedAmount: resolvedAmount,
            agreedPercent: resolvedPercent,
            explicit: resolvedAmount != null,
        };
    });

    const explicitSum = roundMoney(
        specs.filter((s) => s.explicit).reduce((acc, s) => acc + s.agreedAmount, 0)
    );
    const blank = specs.filter((s) => !s.explicit);
    if (explicitSum - price > SUM_TOLERANCE) {
        const error = new Error("Installment amounts exceed the package list price");
        error.statusCode = 400;
        error.code = "INSTALLMENT_SUM";
        throw error;
    }

    if (blank.length) {
        const leftover = roundMoney(Math.max(0, price - explicitSum));
        const share = roundMoney(leftover / blank.length);
        let allocated = 0;
        blank.forEach((s, idx) => {
            const isLast = idx === blank.length - 1;
            const amt = isLast ? roundMoney(leftover - allocated) : share;
            allocated = roundMoney(allocated + amt);
            s.agreedAmount = amt;
            s.agreedPercent = price > 0 ? roundPercent((amt / price) * 100) : 0;
        });
    } else {
        const sum = roundMoney(specs.reduce((acc, s) => acc + s.agreedAmount, 0));
        if (Math.abs(sum - price) > SUM_TOLERANCE) {
            // Nudge the last row so totals match list price.
            const last = specs[specs.length - 1];
            last.agreedAmount = roundMoney(last.agreedAmount + (price - sum));
            last.agreedPercent = price > 0 ? roundPercent((last.agreedAmount / price) * 100) : 0;
        }
    }

    const finalSum = roundMoney(specs.reduce((acc, s) => acc + s.agreedAmount, 0));
    if (Math.abs(finalSum - price) > SUM_TOLERANCE) {
        const error = new Error("Installment amounts must sum to the package list price");
        error.statusCode = 400;
        error.code = "INSTALLMENT_SUM";
        throw error;
    }

    return specs.map((s) => ({
        index: s.index,
        agreedAmount: s.agreedAmount,
        agreedPercent: s.agreedPercent,
    }));
}

function buildInstallmentDueDates({
    count,
    dueMode = "equal_splits",
    dayOfMonth = null,
    startDate = new Date(),
}) {
    const start = new Date(startDate);
    if (Number.isNaN(start.getTime())) {
        const error = new Error("Invalid installment start date");
        error.statusCode = 400;
        throw error;
    }
    const dates = [];
    if (dueMode === "fixed_day_of_month") {
        const day = clampDayOfMonth(dayOfMonth || start.getDate());
        let cursor = nextFixedDayOnOrAfter(start, day);
        // First installment is due at assign (today) when start is before the fixed day;
        // product: first row is the upfront — dueAt = start for index 1.
        dates.push(new Date(start));
        for (let i = 1; i < count; i += 1) {
            cursor = addMonthsClamped(i === 1 ? cursor : dates[i - 1], 1, day);
            // Ensure strictly after previous
            if (cursor.getTime() <= dates[i - 1].getTime()) {
                cursor = addMonthsClamped(dates[i - 1], 1, day);
            }
            dates.push(cursor);
        }
        return dates;
    }

    // equal_splits: first due at start; subsequent every ~30 days
    dates.push(new Date(start));
    for (let i = 1; i < count; i += 1) {
        dates.push(new Date(start.getTime() + i * 30 * DAY_MS));
    }
    return dates;
}

/**
 * Apply initial cash across installments in order (first must receive > 0).
 */
function applyInitialCashToInstallments(installments, initialPaid, now = new Date()) {
    let remaining = roundMoney(initialPaid);
    if (!(remaining > 0)) {
        const error = new Error("First installment payment must be greater than zero");
        error.statusCode = 400;
        error.code = "DEPOSIT_ZERO_NOT_ALLOWED";
        throw error;
    }
    for (const row of installments) {
        if (remaining <= 0) break;
        const need = roundMoney(Math.max(0, row.agreedAmount - (row.paidAmount || 0)));
        if (need <= 0) {
            row.status = "paid";
            row.paidAt = row.paidAt || now;
            continue;
        }
        const apply = roundMoney(Math.min(need, remaining));
        row.paidAmount = roundMoney((row.paidAmount || 0) + apply);
        remaining = roundMoney(remaining - apply);
        if (row.paidAmount + 0.001 >= row.agreedAmount) {
            row.status = "paid";
            row.paidAt = now;
            row.paidAmount = row.agreedAmount;
        } else if (row.paidAmount > 0) {
            row.status = "partial";
        }
    }
    return installments;
}

/**
 * Build a settled full-payment plan with one ledger entry (method + cash collected).
 */
function buildFullPaymentPlan({
    listPrice,
    amountPaid,
    method = null,
    recordedBy = null,
    now = new Date(),
} = {}) {
    const paid = roundMoney(Number(amountPaid) || 0);
    if (!(paid > 0)) {
        const error = new Error("Price paid must be greater than zero");
        error.statusCode = 400;
        error.code = "DEPOSIT_ZERO_NOT_ALLOWED";
        throw error;
    }
    const paymentMethod = normalizePaymentMethod(method, { required: true });
    const price = roundMoney(
        listPrice != null && listPrice !== "" && Number.isFinite(Number(listPrice))
            ? Number(listPrice)
            : paid
    );

    return {
        mode: "full",
        listPrice: price,
        amountPaidTotal: paid,
        balanceDue: 0,
        status: "settled",
        payments: [{
            at: now,
            amount: paid,
            method: paymentMethod,
            kind: "full",
            installmentIndex: null,
            recordedBy,
            note: "Full package payment at assign",
        }],
        restriction: {
            blockedForPayment: false,
            alertId: null,
            resolvedBy: recordedBy,
            resolvedAt: now,
            resolution: "settled",
        },
    };
}

/**
 * Build an installments paymentPlan. First payment (pricePaid / initialPaid) must be > 0.
 */
function buildInstallmentPaymentPlan({
    listPrice,
    initialPaid,
    rows = null,
    count = null,
    dueMode = "equal_splits",
    dayOfMonth = null,
    startDate = new Date(),
    method = null,
    recordedBy = null,
    now = new Date(),
} = {}) {
    const price = roundMoney(listPrice);
    const paid = roundMoney(Number(initialPaid) || 0);
    if (!(paid > 0)) {
        const error = new Error("First installment payment must be greater than zero");
        error.statusCode = 400;
        error.code = "DEPOSIT_ZERO_NOT_ALLOWED";
        throw error;
    }
    const paymentMethod = normalizePaymentMethod(method, { required: true });

    let specs;
    if (Array.isArray(rows) && rows.length) {
        specs = normalizeInstallmentSpecs({ listPrice: price, rows });
    } else {
        const n = Math.max(2, Math.min(24, Math.floor(Number(count) || 0)));
        if (n < 2) {
            const error = new Error("Installments require count >= 2 or explicit rows");
            error.statusCode = 400;
            error.code = "INSTALLMENT_COUNT";
            throw error;
        }
        const equal = Array.from({ length: n }, () => ({}));
        specs = normalizeInstallmentSpecs({ listPrice: price, rows: equal });
    }

    const dueDates = buildInstallmentDueDates({
        count: specs.length,
        dueMode: dueMode === "fixed_day_of_month" ? "fixed_day_of_month" : "equal_splits",
        dayOfMonth,
        startDate: startDate || now,
    });

    let installments = specs.map((spec, i) => ({
        index: spec.index,
        dueAt: dueDates[i],
        agreedAmount: spec.agreedAmount,
        agreedPercent: spec.agreedPercent,
        paidAmount: 0,
        status: "pending",
        paidAt: null,
        adjustments: [],
    }));

    installments = applyInitialCashToInstallments(installments, paid, now);
    const amountPaidTotal = roundMoney(
        installments.reduce((acc, row) => acc + (Number(row.paidAmount) || 0), 0)
    );
    const balanceDue = roundMoney(Math.max(0, price - amountPaidTotal));
    const settled = balanceDue <= 0.001;

    return {
        mode: "installments",
        listPrice: price,
        amountPaidTotal: settled ? price : amountPaidTotal,
        balanceDue: settled ? 0 : balanceDue,
        status: settled ? "settled" : "active",
        installments,
        installmentScheduleMeta: {
            dueMode: dueMode === "fixed_day_of_month" ? "fixed_day_of_month" : "equal_splits",
            dayOfMonth: dueMode === "fixed_day_of_month" ? clampDayOfMonth(dayOfMonth || new Date(startDate || now).getDate()) : null,
        },
        payments: [{
            at: now,
            amount: paid,
            method: paymentMethod,
            kind: "installment",
            installmentIndex: 1,
            recordedBy,
            note: "Initial installment payment at assign",
        }],
        restriction: {
            blockedForPayment: false,
            alertId: null,
            resolvedBy: null,
            resolvedAt: null,
            resolution: null,
        },
    };
}

/**
 * Build a deposit paymentPlan subdoc. Zero deposit is rejected.
 * pricePaid on the subscription should equal amountPaid (cash collected).
 */
function buildDepositPaymentPlan({
    listPrice,
    amountPaid,
    percent,
    settleBy,
    settleByMode,
    periodDays,
    method = null,
    recordedBy = null,
    now = new Date(),
} = {}) {
    const price = Number(listPrice);
    if (!Number.isFinite(price) || price < 0) {
        const error = new Error("listPrice is required for a deposit plan");
        error.statusCode = 400;
        error.code = "LIST_PRICE_REQUIRED";
        throw error;
    }

    let paid = amountPaid != null && amountPaid !== "" ? Number(amountPaid) : null;
    let pct = percent != null && percent !== "" ? Number(percent) : null;

    if (!(paid > 0) && !(pct > 0)) {
        const error = new Error("Deposit must be greater than zero");
        error.statusCode = 400;
        error.code = "DEPOSIT_ZERO_NOT_ALLOWED";
        throw error;
    }
    if (!(paid > 0) && pct > 0) {
        paid = roundMoney((price * pct) / 100);
    }
    if (!(pct > 0) && paid > 0 && price > 0) {
        pct = roundPercent((paid / price) * 100);
    }
    paid = roundMoney(paid);
    if (!(paid > 0)) {
        const error = new Error("Deposit must be greater than zero");
        error.statusCode = 400;
        error.code = "DEPOSIT_ZERO_NOT_ALLOWED";
        throw error;
    }

    const paymentMethod = normalizePaymentMethod(method, { required: true });
    const balanceDue = roundMoney(Math.max(0, price - paid));
    const settled = balanceDue <= 0.001;

    // Paying the full list price at assign is a full payment — do not keep deposit metadata
    // (expected 2nd deposit date, deposit status) that confuses the package detail UI.
    if (settled) {
        return buildFullPaymentPlan({
            listPrice: roundMoney(price),
            amountPaid: paid,
            method: paymentMethod,
            recordedBy,
            now,
        });
    }

    const settle = resolveSettleBy({ settleBy, settleByMode, periodDays, from: now });

    return {
        mode: "deposit",
        listPrice: roundMoney(price),
        amountPaidTotal: paid,
        balanceDue,
        status: "active",
        deposit: {
            initialPaid: paid,
            initialPercent: pct || null,
            initialPaidAt: now,
            settleBy: settle.settleBy,
            settleByMode: settle.settleByMode,
            periodDays: settle.periodDays,
        },
        payments: [{
            at: now,
            amount: paid,
            method: paymentMethod,
            kind: "deposit_initial",
            installmentIndex: null,
            recordedBy,
            note: "Initial (1st) deposit",
        }],
        restriction: {
            blockedForPayment: false,
            alertId: null,
            resolvedBy: null,
            resolvedAt: null,
            resolution: null,
        },
    };
}

function findOverdueInstallment(plan, now = new Date()) {
    if (!plan || plan.mode !== "installments" || !Array.isArray(plan.installments)) return null;
    for (const row of plan.installments) {
        if (row.status === "paid" || row.status === "waived") continue;
        const due = row.dueAt ? new Date(row.dueAt) : null;
        if (!due || Number.isNaN(due.getTime())) continue;
        const owed = roundMoney(Math.max(0, (Number(row.agreedAmount) || 0) - (Number(row.paidAmount) || 0)));
        if (due <= now && owed > 0.001) return row;
    }
    return null;
}

/** Open deposit with remaining balance (package must not start / be usable yet). */
function isMemberDepositUnsettled(subscription) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "deposit") return false;
    if (plan.status === "settled" || plan.status === "waived" || plan.status === "cancelled") return false;
    return (Number(plan.balanceDue) || 0) > 0.001;
}

/**
 * Member deposit late = past expected 2nd deposit (settleBy) with balance still due.
 * No member +14d grace.
 */
function isMemberDepositOverdue(subscription, now = new Date()) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "deposit") return false;
    if (plan.status === "settled" || plan.status === "waived" || plan.status === "cancelled") return false;
    if (plan.status === "overdue") return true;
    const settleBy = plan.deposit?.settleBy;
    if (!settleBy) return false;
    return new Date(settleBy) <= now && (Number(plan.balanceDue) || 0) > 0;
}

function isMemberInstallmentOverdue(subscription, now = new Date()) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "installments") return false;
    if (plan.status === "settled" || plan.status === "waived" || plan.status === "cancelled") return false;
    if (plan.status === "overdue") return true;
    return Boolean(findOverdueInstallment(plan, now));
}

/**
 * Check-in / access blocked when deposit is not fully settled (even before the
 * expected 2nd-deposit date), or when an installment is overdue.
 */
function isMemberPaymentBlocked(subscription, now = new Date()) {
    const plan = effectivePaymentPlan(subscription);
    if (plan.restriction?.blockedForPayment) return true;
    if (plan.status === "overdue") return true;
    if (isMemberDepositUnsettled(subscription)) return true;
    if (isMemberInstallmentOverdue(subscription, now)) return true;
    return false;
}

function findActivePaymentBlockedSubscription(subscriptions, now = new Date()) {
    const list = Array.isArray(subscriptions) ? subscriptions : [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const sub = list[i];
        if (!sub || sub.cancelled || sub.subscriptionStatus === "cancelled") continue;
        if (isMemberPaymentBlocked(sub, now)) return sub;
    }
    return null;
}

function extendSettleBy(subscription, { settleBy, periodDays, now = new Date() } = {}) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "deposit") {
        const error = new Error("Subscription has no deposit payment plan");
        error.statusCode = 400;
        throw error;
    }
    const settle = resolveSettleBy({
        settleBy,
        settleByMode: periodDays ? "period_days" : "date",
        periodDays,
        from: now,
    });
    plan.deposit.settleBy = settle.settleBy;
    plan.deposit.settleByMode = settle.settleByMode;
    plan.deposit.periodDays = settle.periodDays;
    if (plan.status === "overdue") plan.status = "active";
    if (plan.restriction) {
        plan.restriction.blockedForPayment = false;
        plan.restriction.resolvedAt = now;
        plan.restriction.resolution = "settle_by_extended";
    }
    return plan;
}

/**
 * Extend dueAt for a specific installment (or the current overdue/upcoming one).
 */
function extendInstallmentDue(subscription, {
    installmentIndex = null,
    dueAt,
    now = new Date(),
} = {}) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "installments") {
        const error = new Error("Subscription has no installment payment plan");
        error.statusCode = 400;
        throw error;
    }
    const nextDue = new Date(dueAt);
    if (Number.isNaN(nextDue.getTime())) {
        const error = new Error("Invalid installment due date");
        error.statusCode = 400;
        throw error;
    }
    let row = null;
    if (installmentIndex != null) {
        row = (plan.installments || []).find((r) => Number(r.index) === Number(installmentIndex));
    } else {
        row = findOverdueInstallment(plan, now)
            || (plan.installments || []).find((r) => r.status === "pending" || r.status === "partial" || r.status === "overdue");
    }
    if (!row) {
        const error = new Error("No installment found to extend");
        error.statusCode = 404;
        throw error;
    }
    row.dueAt = nextDue;
    if (row.status === "overdue") row.status = row.paidAmount > 0 ? "partial" : "pending";
    if (plan.status === "overdue") plan.status = "active";
    if (plan.restriction) {
        plan.restriction.blockedForPayment = false;
        plan.restriction.resolvedAt = now;
        plan.restriction.resolution = "installment_due_extended";
    }
    return plan;
}

/**
 * Record final cash payment and/or waive remainder for deposit plans.
 */
function settleDeposit(subscription, {
    amountPaid = 0,
    waiveRemainder = false,
    method = null,
    recordedBy = null,
    now = new Date(),
    paidAt = null,
    note = null,
} = {}) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "deposit") {
        const error = new Error("Subscription has no deposit payment plan");
        error.statusCode = 400;
        throw error;
    }
    if (plan.status === "settled" || plan.status === "waived" || plan.status === "cancelled") {
        return plan;
    }

    let paymentAt = now;
    if (paidAt) {
        paymentAt = new Date(paidAt);
        if (Number.isNaN(paymentAt.getTime())) {
            const error = new Error("Invalid payment date");
            error.statusCode = 400;
            error.code = "INVALID_PAYMENT_DATE";
            throw error;
        }
    }

    const cash = roundMoney(Number(amountPaid) || 0);
    if (cash > 0) {
        const paymentMethod = normalizePaymentMethod(method, { required: true });
        plan.amountPaidTotal = roundMoney((Number(plan.amountPaidTotal) || 0) + cash);
        plan.balanceDue = roundMoney(Math.max(0, (Number(plan.listPrice) || 0) - plan.amountPaidTotal));
        plan.payments = Array.isArray(plan.payments) ? plan.payments : [];
        plan.payments.push({
            at: paymentAt,
            amount: cash,
            method: paymentMethod,
            kind: "deposit_settlement",
            installmentIndex: null,
            recordedBy,
            note: note || "2nd deposit settlement",
        });
    }

    if (plan.balanceDue <= 0.001 || waiveRemainder) {
        if (waiveRemainder && plan.balanceDue > 0) {
            plan.payments = Array.isArray(plan.payments) ? plan.payments : [];
            plan.payments.push({
                at: now,
                amount: 0,
                method: PAYMENT_METHOD_OTHER,
                kind: "adjustment",
                installmentIndex: null,
                recordedBy,
                note: note || `Waived remainder ${plan.balanceDue}`,
            });
            plan.balanceDue = 0;
            plan.status = "waived";
        } else {
            plan.balanceDue = 0;
            plan.amountPaidTotal = roundMoney(Number(plan.listPrice) || plan.amountPaidTotal);
            plan.status = "settled";
        }
        if (!plan.restriction) plan.restriction = {};
        plan.restriction.blockedForPayment = false;
        plan.restriction.resolvedBy = recordedBy;
        plan.restriction.resolvedAt = now;
        plan.restriction.resolution = plan.status === "waived" ? "waived" : "settled";
    }

    return plan;
}

/**
 * Record cash toward installments (defaults to current/overdue/first unpaid).
 * Amount may be more or less than agreed — surplus rolls to the next row.
 */
function recordInstallmentPayment(subscription, {
    amountPaid,
    installmentIndex = null,
    method = null,
    recordedBy = null,
    now = new Date(),
    note = null,
    waiveRemainder = false,
} = {}) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "installments") {
        const error = new Error("Subscription has no installment payment plan");
        error.statusCode = 400;
        throw error;
    }
    if (plan.status === "settled" || plan.status === "waived" || plan.status === "cancelled") {
        return plan;
    }

    let cash = roundMoney(Number(amountPaid) || 0);
    if (!(cash > 0) && !waiveRemainder) {
        const error = new Error("Payment amount must be greater than zero");
        error.statusCode = 400;
        error.code = "DEPOSIT_ZERO_NOT_ALLOWED";
        throw error;
    }
    const paymentMethod = cash > 0
        ? normalizePaymentMethod(method, { required: true })
        : null;

    const rows = plan.installments || [];
    let startIdx = 0;
    if (installmentIndex != null) {
        startIdx = rows.findIndex((r) => Number(r.index) === Number(installmentIndex));
        if (startIdx < 0) {
            const error = new Error("Installment not found");
            error.statusCode = 404;
            throw error;
        }
    } else {
        const overdue = findOverdueInstallment(plan, now);
        if (overdue) {
            startIdx = rows.findIndex((r) => r.index === overdue.index);
        } else {
            startIdx = rows.findIndex((r) => r.status === "pending" || r.status === "partial" || r.status === "overdue");
            if (startIdx < 0) startIdx = 0;
        }
    }

    const appliedTo = [];
    if (cash > 0) {
        for (let i = startIdx; i < rows.length && cash > 0; i += 1) {
            const row = rows[i];
            if (row.status === "paid" || row.status === "waived") continue;
            const need = roundMoney(Math.max(0, row.agreedAmount - (row.paidAmount || 0)));
            if (need <= 0) {
                row.status = "paid";
                row.paidAt = row.paidAt || now;
                continue;
            }
            const apply = roundMoney(Math.min(need, cash));
            row.paidAmount = roundMoney((row.paidAmount || 0) + apply);
            cash = roundMoney(cash - apply);
            appliedTo.push(row.index);
            if (row.paidAmount + 0.001 >= row.agreedAmount) {
                row.status = "paid";
                row.paidAt = now;
                row.paidAmount = row.agreedAmount;
            } else {
                row.status = "partial";
            }
        }
        const totalApplied = roundMoney(Number(amountPaid) - cash);
        plan.amountPaidTotal = roundMoney((Number(plan.amountPaidTotal) || 0) + totalApplied);
        plan.payments = Array.isArray(plan.payments) ? plan.payments : [];
        plan.payments.push({
            at: now,
            amount: totalApplied,
            method: paymentMethod,
            kind: "installment",
            installmentIndex: appliedTo[0] || installmentIndex || null,
            recordedBy,
            note: note || "Installment payment",
        });
    }

    plan.balanceDue = roundMoney(Math.max(0, (Number(plan.listPrice) || 0) - (Number(plan.amountPaidTotal) || 0)));

    if (waiveRemainder && plan.balanceDue > 0) {
        for (const row of rows) {
            if (row.status === "paid" || row.status === "waived") continue;
            row.status = "waived";
            row.paidAt = now;
        }
        plan.payments = Array.isArray(plan.payments) ? plan.payments : [];
        plan.payments.push({
            at: now,
            amount: 0,
            method: PAYMENT_METHOD_OTHER,
            kind: "adjustment",
            installmentIndex: null,
            recordedBy,
            note: note || `Waived remainder ${plan.balanceDue}`,
        });
        plan.balanceDue = 0;
        plan.status = "waived";
    } else if (plan.balanceDue <= 0.001) {
        plan.balanceDue = 0;
        plan.amountPaidTotal = roundMoney(Number(plan.listPrice) || plan.amountPaidTotal);
        plan.status = "settled";
        for (const row of rows) {
            if (row.status !== "waived") {
                row.status = "paid";
                row.paidAt = row.paidAt || now;
            }
        }
    } else if (plan.status === "overdue" && !findOverdueInstallment(plan, now)) {
        plan.status = "active";
    }

    if (plan.status === "settled" || plan.status === "waived" || !findOverdueInstallment(plan, now)) {
        if (!plan.restriction) plan.restriction = {};
        if (plan.status === "settled" || plan.status === "waived") {
            plan.restriction.blockedForPayment = false;
            plan.restriction.resolvedBy = recordedBy;
            plan.restriction.resolvedAt = now;
            plan.restriction.resolution = plan.status;
        } else if (!isMemberInstallmentOverdue(subscription, now)) {
            plan.restriction.blockedForPayment = false;
        }
    }

    return plan;
}

/**
 * Edit agreed amount for a pending/partial/overdue installment. Adjustments are append-only.
 */
function adjustInstallmentAgreed(subscription, {
    installmentIndex,
    agreedAmount,
    reason = null,
    by = null,
    now = new Date(),
} = {}) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "installments") {
        const error = new Error("Subscription has no installment payment plan");
        error.statusCode = 400;
        throw error;
    }
    const row = (plan.installments || []).find((r) => Number(r.index) === Number(installmentIndex));
    if (!row) {
        const error = new Error("Installment not found");
        error.statusCode = 404;
        throw error;
    }
    if (row.status === "paid" || row.status === "waived") {
        const error = new Error("Cannot edit a paid or waived installment");
        error.statusCode = 400;
        throw error;
    }
    const next = roundMoney(agreedAmount);
    if (!(next >= 0)) {
        const error = new Error("Agreed amount must be zero or greater");
        error.statusCode = 400;
        throw error;
    }
    const delta = roundMoney(next - (Number(row.agreedAmount) || 0));
    row.agreedAmount = next;
    row.agreedPercent = plan.listPrice > 0 ? roundPercent((next / plan.listPrice) * 100) : row.agreedPercent;
    row.adjustments = Array.isArray(row.adjustments) ? row.adjustments : [];
    row.adjustments.push({
        at: now,
        amountDelta: delta,
        reason: reason || "Agreed amount edited",
        by,
    });
    if (row.paidAmount + 0.001 >= row.agreedAmount && row.agreedAmount > 0) {
        row.status = "paid";
        row.paidAt = now;
        row.paidAmount = row.agreedAmount;
    } else if (row.paidAmount > 0) {
        row.status = "partial";
    }

    // Recompute list-level balance from remaining installment owes (listPrice stays original).
    const owed = roundMoney(
        (plan.installments || []).reduce((acc, r) => {
            if (r.status === "waived" || r.status === "paid") return acc;
            return acc + Math.max(0, (Number(r.agreedAmount) || 0) - (Number(r.paidAmount) || 0));
        }, 0)
    );
    plan.balanceDue = owed;
    if (owed <= 0.001) {
        plan.status = "settled";
        plan.balanceDue = 0;
    }
    return plan;
}

function markDepositOverdue(subscription, { alertId = null, now = new Date() } = {}) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "deposit") return null;
    if (plan.status === "settled" || plan.status === "waived" || plan.status === "cancelled") return null;
    if (!isMemberDepositOverdue(subscription, now) && plan.status !== "overdue") return null;

    plan.status = "overdue";
    if (!plan.restriction) plan.restriction = {};
    plan.restriction.blockedForPayment = true;
    if (alertId) plan.restriction.alertId = alertId;
    return plan;
}

function markInstallmentOverdue(subscription, { alertId = null, now = new Date() } = {}) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "installments") return null;
    if (plan.status === "settled" || plan.status === "waived" || plan.status === "cancelled") return null;

    const overdueRow = findOverdueInstallment(plan, now);
    if (!overdueRow && plan.status !== "overdue") return null;

    if (overdueRow) overdueRow.status = "overdue";
    // Mark any other past-due unpaid rows
    for (const row of plan.installments || []) {
        if (row.status === "paid" || row.status === "waived") continue;
        const due = row.dueAt ? new Date(row.dueAt) : null;
        const owed = roundMoney(Math.max(0, (Number(row.agreedAmount) || 0) - (Number(row.paidAmount) || 0)));
        if (due && due <= now && owed > 0.001) row.status = "overdue";
    }

    plan.status = "overdue";
    if (!plan.restriction) plan.restriction = {};
    plan.restriction.blockedForPayment = true;
    if (alertId) plan.restriction.alertId = alertId;
    return plan;
}

/** Mark deposit or installment plans that are past due. */
function markPaymentPlanOverdue(subscription, opts = {}) {
    const mode = subscription?.paymentPlan?.mode;
    if (mode === "deposit") return markDepositOverdue(subscription, opts);
    if (mode === "installments") return markInstallmentOverdue(subscription, opts);
    return null;
}

function formatDueLabel(value, fallback) {
    if (!value) return fallback;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return fallback;
    return d.toISOString().slice(0, 10);
}

/**
 * Stable API shape for check-in payment blocks so the client can localize via errorCatalog.
 * English `message` remains for logs / unknown clients; `code` + `details.dueDate` drive i18n.
 */
function paymentBlockedPayload(subscription, now = new Date()) {
    const plan = subscription?.paymentPlan;
    if (plan?.mode === "installments") {
        const row = findOverdueInstallment(plan, now) || (plan.installments || []).find((r) => r.status === "overdue");
        const dueDate = formatDueLabel(row?.dueAt, "the installment due date");
        return {
            code: "PACKAGE_INSTALLMENT_OVERDUE",
            message: `Cannot check in — package installment is overdue (due ${dueDate}). Settle the remaining balance to restore access.`,
            details: { kind: "installments", dueDate },
        };
    }
    const dueDate = formatDueLabel(plan?.deposit?.settleBy, "the expected 2nd deposit date");
    if (isMemberDepositOverdue(subscription, now)) {
        return {
            code: "PACKAGE_DEPOSIT_OVERDUE",
            message: `Cannot check in — package 2nd deposit is late (expected ${dueDate}). Settle the remaining balance to start the package.`,
            details: { kind: "deposit", dueDate, late: true },
        };
    }
    return {
        code: "PACKAGE_DEPOSIT_UNSETTLED",
        message: `Cannot check in — package deposit is not fully settled${dueDate && dueDate !== "the expected 2nd deposit date" ? ` (2nd deposit expected by ${dueDate})` : ""}. Pay the remaining balance to start the package.`,
        details: { kind: "deposit", dueDate: dueDate === "the expected 2nd deposit date" ? null : dueDate, late: false },
    };
}

/**
 * When a deposit plan becomes fully settled/waived, package window starts on the
 * actual 2nd-deposit payment date (settledAt).
 */
function applyDepositSettlementStart(subscription, {
    settledAt = new Date(),
    calcEndDate,
    resolveSharedEndDate = null,
} = {}) {
    if (!subscription) return null;
    const start = new Date(settledAt);
    if (Number.isNaN(start.getTime())) {
        const error = new Error("Invalid settlement date");
        error.statusCode = 400;
        error.code = "INVALID_SETTLEMENT_DATE";
        throw error;
    }
    const terms = subscription.packageSnapshot
        || (subscription.package && typeof subscription.package === "object" ? subscription.package : null);
    const duration = terms?.duration;
    if (typeof calcEndDate !== "function" || !duration) {
        const error = new Error("Package duration is required to start the deposit package");
        error.statusCode = 400;
        error.code = "DURATION_REQUIRED";
        throw error;
    }
    let endDate = calcEndDate(start, duration);
    if (typeof resolveSharedEndDate === "function") {
        endDate = resolveSharedEndDate({ startDate: start, fullEndDate: endDate }) || endDate;
    }
    subscription.startDate = start;
    subscription.endDate = endDate;
    if (subscription.subscriptionStatus === "expired") {
        subscription.subscriptionStatus = "active";
    }
    return { startDate: start, endDate };
}

function paymentBlockedMessage(subscription, now = new Date()) {
    return paymentBlockedPayload(subscription, now).message;
}

function currentInstallment(subscription, now = new Date()) {
    const plan = subscription?.paymentPlan;
    if (!plan || plan.mode !== "installments") return null;
    return findOverdueInstallment(plan, now)
        || (plan.installments || []).find((r) => r.status === "partial" || r.status === "pending" || r.status === "overdue")
        || null;
}

module.exports = {
    DAY_MS,
    SUM_TOLERANCE,
    roundMoney,
    roundPercent,
    normalizePaymentMethod,
    effectivePaymentPlan,
    resolveSettleBy,
    normalizeInstallmentSpecs,
    buildInstallmentDueDates,
    buildFullPaymentPlan,
    buildInstallmentPaymentPlan,
    buildDepositPaymentPlan,
    isMemberDepositUnsettled,
    isMemberDepositOverdue,
    isMemberInstallmentOverdue,
    isMemberPaymentBlocked,
    findActivePaymentBlockedSubscription,
    findOverdueInstallment,
    currentInstallment,
    extendSettleBy,
    extendInstallmentDue,
    settleDeposit,
    recordInstallmentPayment,
    adjustInstallmentAgreed,
    markDepositOverdue,
    markInstallmentOverdue,
    markPaymentPlanOverdue,
    paymentBlockedMessage,
    paymentBlockedPayload,
    applyDepositSettlementStart,
};
