import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import AuditLog from "../models/AuditLog";

// writeAudit never throws: an action or targetType missing from the AuditLog
// enums fails validation and the row lands in the dead-letter log instead of
// the audit trail (feature trials, staff identity, member-app payments did,
// Sentry FORMA-API-C/J/K/Y). This scans every audit write in src for string
// literals and checks them against the schema.

const SRC = path.resolve(__dirname, "..");
const ACTIONS = new Set(AuditLog.schema.path("action").enumValues);
const TARGETS = new Set(AuditLog.schema.path("targetType").enumValues);

function sourceFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (["node_modules", "tests", "scripts"].includes(entry.name)) continue;
            out.push(...sourceFiles(p));
        } else if (entry.name.endsWith(".js") && !entry.name.endsWith(".test.js")) {
            out.push(p);
        }
    }
    return out;
}

/** Text from an opening bracket to its match. */
function balanced(src, openIdx) {
    const open = src[openIdx];
    const close = open === "(" ? ")" : "}";
    let depth = 0;
    for (let i = openIdx; i < src.length; i++) {
        if (src[i] === open) depth++;
        else if (src[i] === close && --depth === 0) return src.slice(openIdx, i + 1);
    }
    return src.slice(openIdx);
}

/** Drop `meta: { ... }` objects: their `action` keys are free-form details. */
function withoutMeta(body) {
    let out = body;
    let m;
    while ((m = /\bmeta:\s*\{/.exec(out))) {
        const start = m.index;
        const block = balanced(out, start + m[0].length - 1);
        out = out.slice(0, start) + out.slice(start + m[0].length - 1 + block.length);
    }
    return out;
}

const quoted = (text) => [...text.matchAll(/"([A-Za-z_.]+)"/g)].map((m) => m[1]);

function collect() {
    const found = { actions: [], targets: [] };
    const callRe = /\b(?:writeAudit|writePlatformAudit|AuditLog\.create)\s*\(/g;
    const helperRe = /\b(?:audit|auditSafe)\(\s*(?:req|user)\s*,\s*"([a-z_.]+)"(?:\s*,\s*"([A-Za-z_]+)")?/g;
    for (const file of sourceFiles(SRC)) {
        const src = fs.readFileSync(file, "utf8");
        const rel = path.relative(SRC, file);
        let m;
        while ((m = callRe.exec(src))) {
            const body = withoutMeta(balanced(src, m.index + m[0].length - 1));
            const line = src.slice(0, m.index).split("\n").length;
            // `action: "x"` or `action: cond ? "x" : "y"` up to the next comma/newline
            for (const a of body.matchAll(/\baction:\s*([^,\n]+)/g)) {
                // In `cond ? "x" : "y"` only the branches are actions, not the compared value.
                const value = a[1].includes("?") ? a[1].slice(a[1].indexOf("?") + 1) : a[1];
                for (const v of quoted(value)) found.actions.push({ v, at: `${rel}:${line}` });
            }
            for (const t of body.matchAll(/\btargetType:\s*"([A-Za-z_]+)"/g)) {
                found.targets.push({ v: t[1], at: `${rel}:${line}` });
            }
        }
        for (const h of src.matchAll(helperRe)) {
            const line = src.slice(0, h.index).split("\n").length;
            found.actions.push({ v: h[1], at: `${rel}:${line}` });
            if (h[2]) found.targets.push({ v: h[2], at: `${rel}:${line}` });
        }
    }
    return found;
}

describe("AuditLog enums cover every audit write", () => {
    const { actions, targets } = collect();

    it("finds the audit writes (scanner sanity check)", () => {
        expect(actions.length).toBeGreaterThan(50);
        expect(actions.map((a) => a.v)).toContain("member_app_payment_rejected");
    });

    it("every literal action is in the enum", () => {
        expect(actions.filter((a) => !ACTIONS.has(a.v)).map((a) => `${a.v} @ ${a.at}`)).toEqual([]);
    });

    it("every literal targetType is in the enum", () => {
        expect(targets.filter((t) => !TARGETS.has(t.v)).map((t) => `${t.v} @ ${t.at}`)).toEqual([]);
    });
});
