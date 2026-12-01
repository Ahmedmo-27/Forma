#!/usr/bin/env node
/**
 * Runnable smoke checks for staff/member phone coexistence rules.
 * Run: node scripts/test-staff-member-phone-rules.js
 *
 * Full suite: npx vitest --run src/utils/identityUniqueness*.test.js src/tests/createMember.staffPhoneCoexistence.test.js src/tests/createStaffUser.transferModalCode.test.js
 */

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const files = [
    "src/utils/identityUniqueness.test.js",
    "src/utils/identityUniqueness.memberStaffCoexistence.test.js",
    "src/utils/identityUniqueness.takenPhoneSet.test.js",
    "src/tests/createMember.staffPhoneCoexistence.test.js",
    "src/tests/createStaffUser.transferModalCode.test.js",
];

console.log("Running staff/member phone coexistence vitest suite...\n");
const result = spawnSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["vitest", "--run", ...files],
    { cwd: root, stdio: "inherit", shell: process.platform === "win32" }
);

assert.equal(result.status, 0, "vitest suite failed");
console.log("\nAll staff/member phone coexistence tests passed.");
