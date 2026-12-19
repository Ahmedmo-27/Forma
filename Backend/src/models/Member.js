const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { packagePromotionSchema } = require("./packagePromotionSchema");
const { stripPhoneSpaces } = require("../utils/stripPhoneSpaces");

const noteSchema = new mongoose.Schema({
    text: {
        type: String,
        required: true
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    }
}, { timestamps: true });

const alertSchema = new mongoose.Schema({
    text: {
        type: String,
        required: true
    },
    active: {
        type: Boolean,
        default: true
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    }
}, { timestamps: true });

const logSchema = new mongoose.Schema({
    type: {
        type: String,
        enum: ["check-in", "pt-session", "note", "renewal", "freeze", "assign", "task_completed", "other"],
        default: "other"
    },
    text: {
        type: String,
        required: true
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    // Staff note added when editing a check-in record (text stays the system description)
    note: {
        type: String,
        default: null,
        trim: true,
        maxlength: 500,
    },
    // Branch where a check-in (or related event) occurred
    locationId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Location",
        default: null,
    },
    // Session catalog attendance (gym types with sessions)
    sessionId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Session",
        default: null,
    },
    sessionName: {
        type: String,
        default: null,
        trim: true,
    },
    // Snapshot of the membership package used for a session package check-in
    packageName: {
        type: String,
        default: "",
        trim: true,
        maxlength: 160,
    },
    subscriptionId: {
        type: mongoose.Schema.Types.ObjectId,
        default: null,
    },
    // Linked session slot when the check-in was attached to a roster
    slotId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "SessionSlot",
        default: null,
    },
    // Assigned coach at the time of a PT session check-in (credit stays with this coach if reassigned later)
    coachId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
    },
    // Number of PT sessions consumed by this check-in (usually 1; Head Coach may check in multiple)
    sessionCount: {
        type: Number,
        default: 1,
        min: 1,
    },
    // pt-session only: the PT package it used (the first one, if it used two) and what all its
    // sessions are worth, frozen for coach pay. Unset on old logs; payroll works them out.
    ptSubscriptionId: {
        type: mongoose.Schema.Types.ObjectId,
    },
    sessionValue: {
        type: Number,
        min: 0,
    },
}, { timestamps: true });

const freezeSchema = new mongoose.Schema({
    startDate: {
        type: Date,
        required: true
    },
    endDate: {
        type: Date,
        required: true
    },
    note: {
        type: String,
        default: null
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    endedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    }
}, { timestamps: true });

const invitationSchema = new mongoose.Schema({
    invitedName: {
        type: String,
        required: true
    },
    invitedPhone: {
        type: String,
        default: null
    },
    idFile: {
        type: String,   // stored file path / URL
        default: null
    },
    usedAt: {
        type: Date,
        default: Date.now
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    }
}, { timestamps: true });

// Frozen package terms at purchase time — catalog Package edits must not rewrite these
const packageSnapshotSchema = new mongoose.Schema({
    name: { type: String, required: true },
    activityType: {
        type: String,
        default: "gym"
    },
    categoryId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "SessionCategory",
        default: null,
    },
    duration: {
        type: String,
        required: true,
        // Free-form "N month(s)"; legacy "1 year" still accepted.
    },
    accessType: {
        type: String,
        enum: ["unlimited", "sessions"],
        default: "unlimited",
    },
    sessionLimit: { type: Number, default: 0, min: 0 },
    price: { type: Number, required: true },
    freezeLimitDays: { type: Number, default: 0 },
    invitationLimit: { type: Number, default: 0 },
    renewalDiscountPercent: { type: Number, default: 0, min: 0, max: 100 },
    description: { type: String, default: null },
    hasException: { type: Boolean, default: false },
    isShared: { type: Boolean, default: false },
    sharedMemberCount: { type: Number, default: 2, min: 2, max: 10 },
    free_pt_sessions: { type: Number, default: 0 },
    includesOpenGym: { type: Boolean, default: true },
    opensAllSessions: { type: Boolean, default: false },
    opensSessionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Session" }],
    opensCategoryIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "SessionCategory" }],
    sessionCredits: { type: Number, default: 0, min: 0 },
    sessionAllocations: {
        type: [{
            _id: false,
            refType: { type: String, enum: ["session", "category"], required: true },
            refId: { type: mongoose.Schema.Types.ObjectId, required: true },
            credits: { type: Number, required: true, min: 1 },
        }],
        default: [],
    },
    locationScope: { type: String, enum: ["all", "branches"], default: "all" },
    eligibleLocationIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Location" }],
    promotions: {
        type: [packagePromotionSchema],
        default: [],
    },
}, { _id: false });

/**
 * Optional member payment plan (deposit / installments). Missing = full payment
 * at assign time (legacy). pricePaid remains cash collected so far (revenue).
 * Deposit packages stay unusable until fully settled; settleBy = expected 2nd
 * deposit date (late when past that with balance due). Package start date is the
 * actual 2nd-deposit payment date. Zero deposit not allowed when mode is deposit.
 * Assign roles stay Accountant/Owner/GM; Sales/Receptionist may request
 * deposit/installment exceptions (same pattern as package exception requests).
 */
const paymentPlanAdjustmentSchema = new mongoose.Schema(
    {
        at: { type: Date, default: Date.now },
        amountDelta: { type: Number, default: 0 },
        reason: { type: String, default: null, trim: true, maxlength: 500 },
        by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { _id: false }
);

const paymentPlanInstallmentSchema = new mongoose.Schema(
    {
        index: { type: Number, required: true, min: 1 },
        dueAt: { type: Date, required: true },
        agreedAmount: { type: Number, required: true, min: 0 },
        agreedPercent: { type: Number, min: 0, max: 100, default: null },
        paidAmount: { type: Number, default: 0, min: 0 },
        status: {
            type: String,
            enum: ["pending", "partial", "paid", "overdue", "waived"],
            default: "pending",
        },
        paidAt: { type: Date, default: null },
        adjustments: { type: [paymentPlanAdjustmentSchema], default: [] },
    },
    { _id: false }
);

const paymentPlanLedgerEntrySchema = new mongoose.Schema(
    {
        at: { type: Date, default: Date.now },
        amount: { type: Number, required: true, min: 0 },
        method: {
            type: String,
            // visa | cash | instapay_bank_transfer (+ other for adjustments; card/transfer legacy)
            enum: require("../constants/paymentMethods").MEMBER_LEDGER_METHOD_ENUM,
            default: "cash",
        },
        kind: {
            type: String,
            // deposit_initial | deposit_settlement | installment | full | adjustment
            enum: ["deposit_initial", "deposit_settlement", "installment", "full", "adjustment"],
            default: "full",
        },
        installmentIndex: { type: Number, default: null },
        recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        note: { type: String, default: null, trim: true, maxlength: 500 },
    },
    { _id: false }
);

const paymentPlanSchema = new mongoose.Schema(
    {
        mode: {
            type: String,
            enum: ["full", "deposit", "installments"],
            default: "full",
        },
        listPrice: { type: Number, min: 0, default: null },
        amountPaidTotal: { type: Number, min: 0, default: 0 },
        balanceDue: { type: Number, min: 0, default: 0 },
        status: {
            type: String,
            enum: ["active", "settled", "overdue", "cancelled", "waived"],
            default: "settled",
        },
        deposit: {
            initialPaid: { type: Number, min: 0, default: null },
            initialPercent: { type: Number, min: 0, max: 100, default: null },
            initialPaidAt: { type: Date, default: null },
            settleBy: { type: Date, default: null },
            settleByMode: {
                type: String,
                enum: ["date", "period_days"],
                default: "date",
            },
            periodDays: { type: Number, min: 1, default: null },
        },
        installments: { type: [paymentPlanInstallmentSchema], default: undefined },
        // User chooses equal splits from start OR fixed day-of-month (schema supports both; UI later).
        installmentScheduleMeta: {
            dueMode: {
                type: String,
                enum: ["equal_splits", "fixed_day_of_month"],
                default: "equal_splits",
            },
            dayOfMonth: { type: Number, min: 1, max: 28, default: null },
        },
        payments: { type: [paymentPlanLedgerEntrySchema], default: [] },
        restriction: {
            blockedForPayment: { type: Boolean, default: false },
            alertId: { type: mongoose.Schema.Types.ObjectId, default: null },
            resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
            resolvedAt: { type: Date, default: null },
            resolution: { type: String, default: null, trim: true, maxlength: 500 },
        },
    },
    { _id: false }
);

const subscriptionSchema = new mongoose.Schema({
    subscriptionId: {
        type: Number
        // auto-generated starting from 100, increments globally
    },
    package: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Package",
        required: true
    },
    // Immutable copy of package characteristics at the moment of purchase/payment
    packageSnapshot: {
        type: packageSnapshotSchema,
        default: null
    },
    startDate: {
        type: Date,
        required: true
    },
    endDate: {
        type: Date,
        required: true
    },
    // Branch the sale was made at (reporting only). Null when sold without a desk branch
    // (single-branch gyms, member app). Does not limit where the package is used.
    locationId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Location",
        default: null,
    },
    // Cash collected so far for this subscription (member revenue = pricePaid only)
    pricePaid: {
        type: Number,
        required: true
    },
    discountPercent: {
        type: Number,
        default: 0
    },
    isRenewal: {
        type: Boolean,
        default: false
    },
    isUpgrade: {
        type: Boolean,
        default: false
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    approvedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    salesManager: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    // Refund — stored here so subscriptionSalePrice() deducts it automatically from all revenue calculations
    refundAmount: {
        type: Number,
        default: 0
    },
    refundReason: {
        type: String,
        default: null
    },
    refundedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    refundedAt: {
        type: Date,
        default: null
    },
    refunded: {
        type: Boolean,
        default: false
    },
    cancelled: { type: Boolean, default: false },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Set only when the package is cancelled with no refund. Refunds leave this empty.
    cancelReason: { type: String, default: null, trim: true, maxlength: 500 },
    // completed = all sessions used; expired = endDate passed with sessions left (or time package ended)
    subscriptionStatus: { type: String, enum: ["active", "cancelled", "expired", "completed"], default: "active" },
    // Post-create managerial review. Legacy rows without this field are treated as accepted.
    reviewStatus: {
        type: String,
        enum: ["under_review", "accepted", "denied"],
        default: "under_review",
    },
    reviewedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
    },
    reviewedAt: {
        type: Date,
        default: null,
    },
    reviewReason: {
        type: String,
        default: null,
        trim: true,
        maxlength: 500,
    },
    // Check-ins consumed on session packages (ignored for unlimited)
    sessionsUsed: { type: Number, default: 0, min: 0 },
    // Session attendances consumed from packageSnapshot.sessionCredits
    sessionCreditsUsed: { type: Number, default: 0, min: 0 },
    // Uses per packageSnapshot.sessionAllocations line (refId = session or category id)
    sessionAllocationUsed: {
        type: [{
            _id: false,
            refId: { type: mongoose.Schema.Types.ObjectId, required: true },
            used: { type: Number, default: 0, min: 0 },
        }],
        default: [],
    },
    // Dual-holder shared sale (pool lives on SharedPackageGroup)
    sharedGroupId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "SharedPackageGroup",
        default: null,
    },
    shareRole: {
        type: String,
        enum: ["primary", "secondary"],
        default: undefined,
    },
    // Package moved to someone else. The original sale stays; the fee is extra.
    transferredTo: { type: mongoose.Schema.Types.ObjectId, ref: "Member", default: null },
    transferredToName: { type: String, default: null, trim: true },
    // Package received from someone else. pricePaid stays 0 so the sale is not counted twice.
    transferredFrom: { type: mongoose.Schema.Types.ObjectId, ref: "Member", default: null },
    transferredFromName: { type: String, default: null, trim: true },
    transferFee: { type: Number, default: 0, min: 0 },
    transferredAt: { type: Date, default: null },
    transferredBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Optional; omit for legacy full-pay subscriptions (treat as mode full / settled).
    paymentPlan: {
        type: paymentPlanSchema,
        default: undefined,
    },
    // Gift subscription created from another package's promotion
    giftedFromSubscriptionId: {
        type: Number,
        default: null,
    },
    promotionFulfillment: {
        saleIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Sale" }],
        giftedSubscriptionIds: [{ type: Number }],
    },
}, { timestamps: true });

const memberSchema = new mongoose.Schema({

    name: {
        type: String,
        required: true,
        trim: true
    },

    // Given to everyone added to the system (guests + members). Used for search.
    systemId: {
        type: Number,
    },

    // Given only when a person subscribes. Used for check-in and search.
    memberId: {
        type: Number,
    },

    // Barcode string for card/keytag scanning. Generated from memberId.
    barcode: {
        type: String,
    },

    // true = has an active or past subscription, false = guest only
    isMember: {
        type: Boolean,
        default: false
    },

    // Spaces inside a number are dropped: "0100 123 1258" -> "01001231258".
    phones: {
        type: String,
        required: true,
        set: stripPhoneSpaces,
    },

    // Canonical phone used for global uniqueness. Display stays on phones.
    phoneKey: {
        type: String,
        trim: true,
    },

    nationalId: {
        type: String,   
        default: null
    },

    photo: {
        type: String,
        default: null
    },

    // The picture the member picks in the app, shown only to them there. "photo" above stays the gym's
    // (check-in, gates); members can't change that one.
    appPhoto: {
        type: String,
        default: null
    },

    gender: {
        type: String,
        enum: ["male", "female"],
        default: null
    },

    birthdate: {
        type: Date,
        default: null
    },

    // guest = not subscribed yet, active/frozen/expired = member
    status: {
        type: String,
        enum: ["guest", "active", "frozen", "expired"],
        default: "guest"
    },

    source: {
        type: String,
        enum: ["Social media", "Walk in", "Word of mouth", "referral", "sales call", "data entry", "others"],
        default: null
    },

    assignedSales: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },

    // Members and guests belong to the gym, never to a branch. Where a package can be
    // used is set on the package (locationScope / eligibleLocationIds); the branch a
    // sale happened at is stamped on each subscription (subscriptions.locationId).

    // Branch the person was first added at. It only decides which branch lists a guest;
    // it never limits what they can buy or where they can train. null = every branch.
    createdLocationId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Location",
        default: null
    },

    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    // Current active package is read from subscriptions[last].package — not stored separately

    // Full subscription history (each renewal creates a new entry)
    subscriptions: [subscriptionSchema],

    // Freeze days consumed in current subscription
    freezeDaysUsed: {
        type: Number,
        default: 0
    },

    // Invitations consumed in current subscription
    invitationsUsed: {
        type: Number,
        default: 0
    },

    isBlocked: {
        type: Boolean,
        default: false,
    },
    restrictionType: {
        type: String,
        enum: ["lock", "suspend"],
        default: null,
    },
    suspendedUntil: {
        type: Date,
        default: null,
    },
    blockedReason: {
        type: String,
        default: null,
    },
    blockedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
    },
    blockedAt: {
        type: Date,
        default: null,
    },


    // Current couch assigned to the member
    current_couch:{
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },

    // Couch subscription status
    couch_subscription_status: {
        type: String,
        enum: ["active", "transferred", "expired","interested","not interested"],
        default: null
    },
    
    PT_sessions:{
        type: Number,
        default:0
    },

    used_PT_sessions:{
        type: Number,
        default:0
    },

    PT_sessions_expDate:{
        type: Date,
    },

    PT_sessions_startDate:{
        type: Date,
    },

    pt_subscriptions: [{
        sessions: { type: Number, required: true },
        startDate: { type: Date, required: true },
        endDate: { type: Date, required: true },
        durationMonths: { type: Number, required: true },
        pricePaid: { type: Number, default: 0 },
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        createdAt: { type: Date, default: Date.now },
        refundAmount: {
            type: Number,
            default: 0
        },
        refundReason: {
            type: String,
            default: null
        },
        refundedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        refundedAt: {
            type: Date,
            default: null
        },
        refunded: {
            type: Boolean,
            default: false
        }
    }],

    lastQrSentAt: {
        type: Date,
        default: null,
    },

    notes:       [noteSchema],
    alert:       [alertSchema],
    couch_notes: [noteSchema],
    freeze:      [freezeSchema],
    invitations: [invitationSchema],
    userlog:     [logSchema]

}, { timestamps: true });

memberSchema.plugin(tenantPlugin);

// Every new contract is in the name of the member's assigned rep, whoever created it;
// a member without one gets the default rep (the GM) first.
// Only new rows: later reassignment or an edited sales person must not be overwritten.
memberSchema.pre("validate", async function stampContractSeller() {
    const added = (this.subscriptions || []).filter((sub) => sub.isNew);
    if (!added.length) return;
    if (!this.assignedSales && this.isSelected("assignedSales")) {
        const { resolveSalesAssignee } = require("../utils/salesAssignment");
        this.assignedSales = await resolveSalesAssignee(null, added[0].locationId || this.createdLocationId);
    }
    if (!this.assignedSales) return;
    for (const sub of added) sub.salesManager = this.assignedSales;
});

// ── Compound Indexes for Multi-Tenant Performance & Isolation ────────────────
memberSchema.index(
    { tenantId: 1, systemId: 1 },
    { unique: true, partialFilterExpression: { systemId: { $type: "number" } } }
);
memberSchema.index(
    { tenantId: 1, memberId: 1 },
    { unique: true, partialFilterExpression: { memberId: { $type: "number" } } }
);
memberSchema.index(
    { tenantId: 1, barcode: 1 },
    { unique: true, partialFilterExpression: { barcode: { $type: "string" } } }
);

memberSchema.index({ tenantId: 1, status: 1, systemId: 1 });
memberSchema.index({ tenantId: 1, assignedSales: 1, status: 1 });
memberSchema.index({ tenantId: 1, assignedSales: 1, systemId: 1 });
memberSchema.index({ tenantId: 1, "subscriptions.startDate": 1 });
memberSchema.index({ tenantId: 1, current_couch: 1 });
memberSchema.index({ tenantId: 1, isBlocked: 1 });
memberSchema.index({ tenantId: 1, name: 1 });
memberSchema.index({ tenantId: 1, phones: 1 });
memberSchema.index(
    { tenantId: 1, phoneKey: 1 },
    { unique: true, partialFilterExpression: { phoneKey: { $gt: "" } } }
);
memberSchema.index({ tenantId: 1, "subscriptions.locationId": 1 });
memberSchema.index({ tenantId: 1, createdAt: -1, _id: -1 });
memberSchema.index({ tenantId: 1, "subscriptions.endDate": 1 });
memberSchema.index({ tenantId: 1, "userlog.type": 1, "userlog.createdAt": -1 });
// GET /uploads/:filename finds the owning member by any of these.
memberSchema.index({ tenantId: 1, photo: 1 });
memberSchema.index({ tenantId: 1, nationalId: 1 });
memberSchema.index({ tenantId: 1, "invitations.idFile": 1 });
memberSchema.index(
    { status: 1 },
    { partialFilterExpression: { status: "frozen" }, name: "frozen_members_partial" }
);
memberSchema.index(
    { "freeze.startDate": 1 },
    {
        partialFilterExpression: { status: "active", "freeze.startDate": { $type: "date" } },
        name: "active_members_freeze_start_partial",
    }
);
memberSchema.index(
    { suspendedUntil: 1 },
    {
        partialFilterExpression: { isBlocked: true, restrictionType: "suspend" },
        name: "suspended_members_until_partial",
    }
);

module.exports = mongoose.models.Member || mongoose.model("Member", memberSchema);