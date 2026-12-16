/**
 * Questions about the gym's data that Forma Bot has no ready answer for.
 * The AI model only picks a table, filters and a measure (the "spec"). It never sees a result:
 * services/botData.js loads the rows, this file counts them, and the dashboard writes the sentences.
 */
const { z } = require("zod");
const { weekdayOfKey } = require("./bi/time");
const { dateRangeError } = require("../utils/revenueUtils");

const MONEY = "money";
const NUMBER = "number";
const YES_NO = ["yes", "no"];

/**
 * fields: null for free text, a list for fixed values, MONEY or NUMBER for something to add up.
 * name: the text field that names one row. dates: date fields, the main one first.
 * standing: true when the rows describe now, so they are not cut to a period unless one was asked for.
 */
const TABLES = {
    sales: {
        about: "money from members: packages, PT packs and drop-ins, one row per sale",
        fields: { kind: ["package", "pt pack", "gym drop-in", "class drop-in"], item: null, rep: null, member: null, branch: null, renewal: YES_NO, money: MONEY, discount: MONEY },
        notes: "item = package or class name; rep = sales person; money = paid after refunds; discount = list price minus price paid",
        name: "member",
        dates: ["date"],
    },
    payments: {
        about: "money received and how it was paid, one row per payment, on the day it was paid",
        fields: { payment: ["cash", "card", "instapay", "wallet", "unknown"], kind: ["package", "pt pack", "gym drop-in", "class drop-in", "shop"], item: null, member: null, branch: null, money: MONEY },
        notes: "card = Visa; instapay = InstaPay or bank transfer; unknown = the method was not recorded; refunds are not taken off. Only for how people paid; use sales for revenue",
        name: "member",
        dates: ["date"],
    },
    unpaid: {
        about: "what members still owe on deposits and installments, one row per amount due",
        fields: { member: null, package: null, rep: null, branch: null, plan: ["deposit", "installments"], late: YES_NO, owed: MONEY },
        notes: "late = its due date has passed",
        name: "member",
        dates: ["due"],
        standing: true,
    },
    refunds: {
        about: "money given back, one row per refund",
        fields: { kind: ["package", "pt pack"], item: null, rep: null, member: null, branch: null, reason: null, money: MONEY },
        name: "member",
        dates: ["date"],
    },
    members: {
        about: "every member and guest as they are now",
        fields: { status: ["guest", "active", "frozen", "expired"], gender: ["male", "female"], source: ["Social media", "Walk in", "Word of mouth", "referral", "sales call", "data entry", "others"], rep: null, coach: null, package: null, member: null, blocked: YES_NO, age: NUMBER, agegroup: ["under 18", "18-24", "25-34", "35-44", "45-54", "55+"], away: NUMBER },
        notes: "Instagram, Facebook and TikTok are Social media; package = their latest package; ends = when it ends; birthday = the next one, or the one in the dates asked for; away = days since their last visit, use it with status active for who stopped coming",
        name: "member",
        dates: ["joined", "ends", "birthday"],
        standing: true,
    },
    checkins: {
        about: "gym visits, one row per check-in",
        fields: { member: null, branch: null, class: null },
        name: "member",
        dates: ["date"],
        hours: true,
    },
    pt: {
        about: "PT sessions used",
        fields: { coach: null, member: null, sessions: NUMBER },
        name: "member",
        dates: ["date"],
        hours: true,
    },
    classes: {
        about: "scheduled classes, one row per class",
        fields: { class: null, coach: null, branch: null, status: ["scheduled", "cancelled"], places: NUMBER, booked: NUMBER, attended: NUMBER },
        name: "class",
        dates: ["date"],
        hours: true,
    },
    bookings: {
        about: "class bookings made by members",
        fields: { class: null, member: null, branch: null, status: ["reserved", "confirmed", "attended", "cancelled", "no_show"] },
        name: "member",
        dates: ["date"],
        hours: true,
    },
    waitlist: {
        about: "people waiting for a place in a full class that has not started, one row per person",
        fields: { class: null, member: null, branch: null, status: ["waiting", "held"] },
        notes: "held = a place opened and is kept for them until they confirm; date = when the class is",
        name: "member",
        dates: ["date"],
        hours: true,
        standing: true,
    },
    shop: {
        about: "products sold in the shop, one row per product on a receipt",
        fields: { product: null, vendor: null, branch: null, cashier: null, payment: ["cash", "card", "wallet"], units: NUMBER, money: MONEY, gymshare: MONEY },
        notes: "money and units are after refunds",
        name: "product",
        dates: ["date"],
        hours: true,
    },
    products: {
        about: "the shop's products and stock now",
        fields: { product: null, vendor: null, branch: null, low: YES_NO, stock: NUMBER, price: MONEY },
        notes: "low = yes when stock is at or under its low-stock limit",
        name: "product",
        dates: [],
        standing: true,
    },
    staff: {
        about: "staff accounts now",
        fields: { staff: null, role: ["Owner", "General Manager", "Sales Manager", "Sales", "Receptionist", "Accountant", "Head Coach", "Coach", "Retail"] },
        name: "staff",
        dates: [],
        standing: true,
    },
};

/** A class given by two coaches counts for each of them. */
const partsOf = (row, field) => (field === "coach" ? String(row.coach || "").split(", ") : [row[field]]);

const DATE_GROUPS = ["day", "weekday", "month"];
const SHOWN = 10;
const SHOWN_DATES = 31;

// "gold package" is the package called Gold.
const KIND_WORDS = /(?:^| )(?:the|package|membership|class|session|coach|branch|باقه|الباقه|اشتراك|حصه|كوتش|فرع)(?= |$)/g;

const isAmount = (kind) => kind === MONEY || kind === NUMBER;
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** A spec that names only things the table has. Both the AI's reply and the browser's request go through it. */
const querySpec = z.object({
    table: z.enum(Object.keys(TABLES)),
    measure: z.enum(["count", "unique", "sum", "avg", "max", "min", "list"]).default("count"),
    field: z.string().max(20).nullish(),
    by: z.string().max(20).nullish(),
    order: z.enum(["most", "least"]).default("most"),
    where: z.array(z.object({
        field: z.string().max(20),
        is: z.enum(["is", "not", "over", "under"]).default("is"),
        value: z.union([z.string().trim().min(1).max(80), z.number().finite()]),
    })).max(5).default([]),
    dates: z.string().max(20).nullish(),
    from: dateKey.nullish(),
    to: dateKey.nullish(),
}).superRefine((spec, ctx) => {
    const refuse = (message) => ctx.addIssue({ code: "custom", message });
    const { fields, dates, hours } = TABLES[spec.table];
    const kindOf = (name) => (Object.hasOwn(fields, name) ? fields[name] : undefined);
    const groups = [...(dates.length ? DATE_GROUPS : []), ...(hours ? ["hour"] : [])];
    if (["sum", "avg", "max", "min"].includes(spec.measure) && !isAmount(kindOf(spec.field))) refuse("Not a number to add up");
    if (spec.measure === "unique" && (kindOf(spec.field) === undefined || isAmount(kindOf(spec.field)))) refuse("Not something to count once");
    if (spec.measure === "list" && spec.field && kindOf(spec.field) === undefined && !dates.includes(spec.field)) refuse("Unknown field");
    if (spec.by && !groups.includes(spec.by) && (kindOf(spec.by) === undefined || isAmount(kindOf(spec.by)))) refuse("Unknown group");
    if (spec.dates && !dates.includes(spec.dates)) refuse("Unknown date");
    for (const { field, is, value } of spec.where) {
        const kind = kindOf(field);
        if (kind === undefined) refuse("Unknown filter");
        else if (isAmount(kind) ? typeof value !== "number" : is === "over" || is === "under") refuse("Wrong filter for this field");
        else if (Array.isArray(kind) && !kind.includes(value)) refuse("Unknown value");
    }
    if (spec.from || spec.to) {
        const error = dateRangeError(spec.from, spec.to);
        if (error) refuse(error);
    }
});

/** What the dashboard sends: the AI's spec, and the dates to compare with. Tables that grow always need dates. */
const dataBody = querySpec.and(z.object({ prevFrom: dateKey.nullish(), prevTo: dateKey.nullish() })).superRefine((spec, ctx) => {
    if ((spec.prevFrom || spec.prevTo) && (!spec.from || dateRangeError(spec.prevFrom, spec.prevTo))) ctx.addIssue({ code: "custom", message: "Wrong dates to compare with" });
    if (!spec.from && !TABLES[spec.table].standing) ctx.addIssue({ code: "custom", message: "Dates are needed" });
});

/** The spec in an AI reply, or null when it is not usable. */
function parseSpec(json) {
    try {
        const parsed = querySpec.safeParse(JSON.parse(json));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

/** The tables as the AI model reads them. */
function describeTables(names) {
    return names.map((name) => {
        const { about, fields, notes, dates, hours } = TABLES[name];
        const list = Object.entries(fields).map(([field, kind]) => {
            if (Array.isArray(kind)) return `${field}(${kind.join("|")})`;
            return isAmount(kind) ? `${field}#` : field;
        });
        const groups = [...(dates.length ? DATE_GROUPS : []), ...(hours ? ["hour"] : [])];
        return `${name}: ${about}. Fields: ${list.join(", ")}.${dates.length > 1 ? ` Dates: ${dates.join(", ")}.` : ""}${groups.length ? ` Also by: ${groups.join(", ")}.` : ""}${notes ? ` ${notes}.` : ""}`;
    }).join("\n");
}

// ة/ه, ى/ي and أ/ا are typed either way.
const fold = (text) => String(text ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ًͯ-ٰٕ]/g, "").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();

/** Keeps the rows that fit the filters. named: what each typed name was taken to mean. */
function filterRows(rows, { table, where }) {
    const named = [];
    let kept = rows;
    for (const { field, is, value } of where) {
        const kind = TABLES[table].fields[field];
        if (isAmount(kind)) {
            const tests = { is: (n) => n === value, not: (n) => n !== value, over: (n) => n > value, under: (n) => n < value };
            kept = kept.filter((row) => tests[is](row[field]));
            named.push({ field, is, values: [value] });
            continue;
        }
        // "Ahmed" means everyone called Ahmed, unless someone is called exactly that.
        const wanted = fold(value);
        const present = [...new Set(rows.flatMap((row) => partsOf(row, field)).filter(Boolean))];
        const exact = present.filter((text) => fold(text) === wanted);
        const like = (part) => (part ? present.filter((text) => fold(text).includes(part)) : []);
        let matches = exact.length || kind ? exact : like(wanted);
        if (!matches.length && !kind) matches = like(wanted.replace(KIND_WORDS, "").trim());
        const set = new Set(matches);
        kept = kept.filter((row) => partsOf(row, field).some((part) => set.has(part)) === (is !== "not"));
        named.push({ field, is, values: matches.length ? matches.slice(0, 5) : [value], more: Math.max(0, matches.length - 5), ...(!matches.length && !kind && { unknown: true }) });
    }
    return { rows: kept, named };
}

function measure(rows, { measure: kind, field }) {
    if (kind === "count" || kind === "list") return rows.length;
    if (kind === "unique") return new Set(rows.map((row) => (field === "member" ? row.memberKey || row.member : row[field])).filter(Boolean)).size;
    const values = rows.map((row) => row[field]).filter((value) => Number.isFinite(value));
    if (kind === "sum") return round(values.reduce((sum, value) => sum + value, 0));
    if (!values.length) return null;
    if (kind === "avg") return round(values.reduce((sum, value) => sum + value, 0) / values.length);
    return values.reduce((best, value) => (kind === "max" ? Math.max(best, value) : Math.min(best, value)));
}

const round = (value) => Math.round(value * 100) / 100;

function groupKey(row, by, date) {
    if (by === "hour") return row.hour;
    if (!DATE_GROUPS.includes(by)) return by === "member" ? row.memberKey || row.member : row[by];
    const day = row[date];
    if (!day || by === "day") return day;
    return by === "month" ? day.slice(0, 7) : weekdayOfKey(day, "UTC");
}

function groupRows(rows, by, date) {
    const groups = new Map();
    for (const row of rows) {
        for (const part of by === "coach" ? partsOf(row, by) : [groupKey(row, by, date)]) {
            const key = part ?? "";
            if (!groups.has(key)) groups.set(key, { label: by === "member" ? row.member : key, rows: [] });
            groups.get(key).rows.push(row);
        }
    }
    return groups;
}

/**
 * Counts loaded rows. allRows cover the earlier dates too when there are any to compare with.
 * { value, previous, rows, named, groups: [{ label, value, previous }], groupCount, top, bottom, mover, list }
 */
function summarise(allRows, spec) {
    const { table, by, order, from, to, prevFrom, prevTo } = spec;
    const date = spec.dates || TABLES[table].dates[0];
    const { rows, named } = filterRows(allRows, spec);
    const between = (start, end) => rows.filter((row) => row[date] && row[date] >= start && row[date] <= end);
    const now = from && date ? between(from, to) : rows;
    const before = prevFrom && date ? between(prevFrom, prevTo) : null;
    const result = { value: measure(now, spec), previous: before && measure(before, spec), rows: now.length, named };

    if (spec.measure === "list") {
        const { name } = TABLES[table];
        const field = spec.field && spec.field !== name ? spec.field : null;
        const sorted = field
            ? [...now].sort((a, b) => {
                if (a[field] == null || b[field] == null) return (a[field] == null) - (b[field] == null);
                const up = typeof a[field] === "number" ? a[field] - b[field] : String(a[field]).localeCompare(String(b[field]));
                return order === "least" ? up : -up;
            })
            : now;
        result.list = sorted.slice(0, SHOWN).map((row) => ({ label: row[name] || "", value: field ? row[field] ?? "" : "" }));
        return result;
    }
    if (!by) return result;

    const dated = DATE_GROUPS.includes(by) || by === "hour";
    const earlier = before && groupRows(before, by, date);
    const current = groupRows(now, by, date);
    const groups = [...current].map(([key, group]) => ({
        label: group.label,
        value: measure(group.rows, spec),
        previous: earlier ? measure(earlier.get(key)?.rows || [], spec) : null,
    })).filter((group) => group.value != null);
    const ranked = [...groups].sort((a, b) => (order === "least" ? a.value - b.value : b.value - a.value));
    const shown = dated ? [...groups].sort((a, b) => (a.label < b.label ? -1 : 1)).slice(-SHOWN_DATES) : ranked.slice(0, SHOWN);

    // What moved the total most, counting groups that are gone this time. A date has no earlier self.
    let mover = null;
    if (earlier && !dated && ["count", "sum"].includes(spec.measure)) {
        for (const key of new Set([...current.keys(), ...earlier.keys()])) {
            const change = round(measure(current.get(key)?.rows || [], spec) - measure(earlier.get(key)?.rows || [], spec));
            if (change && (!mover || Math.abs(change) > Math.abs(mover.change))) mover = { label: (current.get(key) || earlier.get(key)).label, change };
        }
    }
    return { ...result, groups: shown, groupCount: groups.length, top: ranked[0] || null, bottom: ranked.at(-1) || null, mover };
}

/** The days to load: both periods in one go. Null when the question has no dates. */
const loadRange = ({ from, to, prevFrom }) => (from ? { from: prevFrom && prevFrom < from ? prevFrom : from, to } : null);

module.exports = { TABLES, MONEY, NUMBER, DATE_GROUPS, querySpec, dataBody, parseSpec, describeTables, summarise, loadRange };
