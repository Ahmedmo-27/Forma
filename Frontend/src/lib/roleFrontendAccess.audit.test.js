/**
 * Audit: every role can reach every frontend page/feature their access keys unlock.
 *
 * For each granted key that maps to a page:
 *  1. PrivateRoute must let them in (or an equivalent sibling page).
 *  2. If this role is a primary audience for that key (catalog defaultRoles,
 *     or a Management-hub card), the page must be discoverable from the
 *     sidebar, an equivalent primary tab, or a Management hub card.
 *
 * This is the general form of the Sales / packages bug: access granted, but
 * no UI path to use it.
 */
import { describe, expect, it } from "vitest";
import { ACCESS_CATALOG } from "../../../Backend/src/config/accessCatalog.js";
import { EXPECTED_KEYS, GYM_ROLES } from "../../../Backend/src/tests/roles/expectedAccess.js";
import { canEnterRoute } from "./routeAccess.js";
import { canSeeRoute, guardForPath } from "./canSeeRoute.js";
import { hasManagementAccess, MANAGEMENT_ACCESS_KEYS } from "./managementAccess.js";
import { hasReportsAccess, reportCardsFor, REPORT_HUB_PATHS, REPORTS_HUB_PATH } from "./reportsAccess.js";
import { visibleNavItems } from "./tenantNav.js";
import { TENANT_GUARDS } from "./tenantGuards.js";

const on = () => true;

/** Action keys used on an existing page — not their own destination. */
const ABILITY_ONLY = new Set([
  "comments",
  "whatsapp_send",
  "inbox_reply",
  "view_phones",
  "request_package",
  "bypass_package_approval",
  "edit_member_profile",
  "edit_member_name_gender",
  "assign_pt",
  "coach_notes",
  "coach_templates_save",
  "coach_templates_delete",
  "refunds",
  "package_transfers",
  "change_role",
  "request_feature_trials",
  "member_detail_columns",
  "custom_member_ids",
  "retail_manage", // opened from Bar & Shop tools
]);

/**
 * Keys a role holds only as an action on another API, with no page of their own.
 * Coach request keys act on /api/coach-requests; /sales/requests (the sales request
 * list) refuses Coach on the server, so it is not Coach's destination.
 */
const ROLE_ABILITY_ONLY = {
  Coach: new Set(["request_assignment", "request_takeover"]),
};

/**
 * Access key → page unlocked by a Management hub card.
 * Keep in sync with the `show` map in pages/Management.jsx.
 */
const MANAGEMENT_CARD_BY_KEY = {
  coach_foods: "/coach/foods",
  coach_exercises: "/coach/exercises",
  coach_clients: "/coach/clients",
  management: "/management",
  packages: "/sales/packages",
  packages_create: "/sales/packages",
  packages_update: "/sales/packages",
  packages_delete: "/sales/packages",
  approve_requests: "/sales/requests",
  request_assignment: "/sales/requests",
  request_takeover: "/sales/requests",
  sales_team: "/sales/team",
  staff: "/sales/staff",
  whatsapp_templates: "/sales/whatsapp-templates",
  app_push: "/app-notifications",
  contracts: "/accounting/contract-history",
  coach_team: "/coach/team",
  coach_targets: "/coach/team",
  coach_staff: "/coach/staff",
  my_transfers: "/coach/my-transfers",
  coach_attendance: "/coach/attendance",
  coach_transfer: "/tasks",
  transfer: "/management/quick-transfer",
  teams_overview: "/owner/teams",
  access_control: "/management/access",
  package_approvals: "/accounting/package-requests",
  maintenance_checklist: "/maintenance",
  manage_maintenance: "/maintenance",
  retail_reports: "/retail/reports",
  payroll: "/payroll",
  payroll_team: "/payroll",
  staff_attendance: "/payroll/attendance",
  accounting_dashboard: "/accounting/dashboard",
  check_in: "/checkin", // primary check-in; drop-ins card is separate and plan-gated
};

const LEGACY_PATHS = new Set(["/sales/transfer", "/coach/transfer"]);

/** Sibling tabs that count as the same feature surface. */
const EQUIVALENT_NAV = {
  members: ["/members", "/sales/members", "/coach/members"],
  sales_members: ["/members", "/sales/members", "/coach/members"],
  coach_members: ["/members", "/sales/members", "/coach/members"],
  member_profile: ["/members", "/sales/members", "/coach/members"],
  sales_dashboard: ["/owner/dashboard", "/sales/dashboard", "/coach/dashboard", "/accounting/dashboard"],
  coach_dashboard: ["/owner/dashboard", "/sales/dashboard", "/coach/dashboard", "/accounting/dashboard"],
  accounting_dashboard: ["/accounting/dashboard", "/management"],
  owner_dashboard: ["/owner/dashboard"],
  check_in: ["/checkin", "/coach/checkin"],
  coach_checkin: ["/checkin", "/coach/checkin"],
  // Staff check members into a class from its row on the schedule.
  class_checkin: ["/coach/classes", "/sales/schedule", "/management"],
  my_call_center: ["/sales/my-callcenter", "/sales/callcenter"],
  manager_call_center: ["/sales/callcenter", "/sales/my-callcenter"],
  coach_targets: ["/coach/team", "/coach/targets", "/management"],
  targets: ["/reports"],
  pt_report: ["/reports"],
  retail_reports: ["/retail/reports", "/management"],
  reports: ["/reports", "/analytics"],
  access_control: ["/owner/access", "/management/access", "/management"],
  my_transfers: ["/coach/my-transfers", "/management"],
};

function user(role, access = EXPECTED_KEYS[role]) {
  return { role, access: [...access] };
}

function catalogEntry(key) {
  return ACCESS_CATALOG.find((item) => item.key === key) || null;
}

function destinationsFor(key) {
  const dest = new Set();
  if (MANAGEMENT_CARD_BY_KEY[key]) dest.add(MANAGEMENT_CARD_BY_KEY[key]);
  const path = catalogEntry(key)?.path;
  if (path) dest.add(path);
  const navTo = catalogEntry(key)?.nav?.to;
  if (navTo) dest.add(navTo);
  return [...dest].filter((p) => p && !LEGACY_PATHS.has(p) && !String(p).includes(":"));
}

function navPaths(role, access) {
  return visibleNavItems(user(role, access), on).map((item) => item.to);
}

function canOpen(role, access, path) {
  const guard = guardForPath(path);
  if (!guard) return false;
  const u = user(role, access);
  return canEnterRoute(u, guard) && canSeeRoute(u, on, path);
}

/**
 * Primary audience = catalog defaultRoles or any hub-card key. The Owner holds
 * every feature by default, so its primary audience is the General Manager set
 * plus the owner-group tools; role-specific pages (a coach's own queue) need not
 * sit in the owner's sidebar.
 */
function requiresDiscoverability(role, key) {
  if (MANAGEMENT_CARD_BY_KEY[key] || MANAGEMENT_ACCESS_KEYS.includes(key)) return true;
  const entry = catalogEntry(key);
  const defaults = entry?.defaultRoles || [];
  if (role === "Owner") return defaults.includes("General Manager") || entry?.group === "Owner";
  return defaults.includes(role);
}

function isDiscoverable(role, access, key, path) {
  const paths = navPaths(role, access);
  if (paths.includes(path)) return true;

  const equivalents = EQUIVALENT_NAV[key] || [];
  if (equivalents.some((p) => paths.includes(p) && p !== "/management")) return true;

  const hubPath = MANAGEMENT_CARD_BY_KEY[key];
  if (hubPath && paths.includes("/management") && hasManagementAccess(user(role, access))) {
    return true;
  }

  if (key === "access_control" && (paths.includes("/owner/access") || paths.includes("/management/access"))) {
    return true;
  }

  // Hub keys may list /management as the discoverability surface once the card exists.
  if (hubPath && equivalents.includes("/management") && paths.includes("/management")) {
    return true;
  }

  return false;
}

describe("Role → frontend access audit", () => {
  it("lets every role open each page their access keys unlock", () => {
    const gaps = [];

    for (const role of GYM_ROLES) {
      const access = EXPECTED_KEYS[role];
      for (const key of access) {
        if (ABILITY_ONLY.has(key)) continue;
        if (ROLE_ABILITY_ONLY[role]?.has(key)) continue;

        const destinations = destinationsFor(key);
        if (!destinations.length) continue;

        const openable = destinations.filter((path) => canOpen(role, access, path));
        if (openable.length) continue;

        const alt = (EQUIVALENT_NAV[key] || []).find((p) => canOpen(role, access, p));
        if (alt) continue;

        gaps.push({
          role,
          key,
          paths: destinations,
          issue: "cannot-enter-any-destination",
        });
      }
    }

    if (gaps.length) {
      // eslint-disable-next-line no-console
      console.error(
        "Enterability gaps:\n" +
          gaps.map((g) => `  ${g.role} · ${g.key} → ${g.paths.join("|")} (${g.issue})`).join("\n"),
      );
    }
    expect(gaps).toEqual([]);
  });

  it("makes every primary-audience page discoverable in the sidebar or Management hub", () => {
    const gaps = [];

    for (const role of GYM_ROLES) {
      const access = EXPECTED_KEYS[role];
      for (const key of access) {
        if (ABILITY_ONLY.has(key)) continue;
        if (!requiresDiscoverability(role, key)) continue;

        const destinations = destinationsFor(key);
        if (!destinations.length) continue;

        const reachable = destinations.filter((path) => canOpen(role, access, path));
        const checkPaths = reachable.length ? reachable : destinations;

        const discovered = checkPaths.some((path) => isDiscoverable(role, access, key, path));
        if (!discovered) {
          gaps.push({
            role,
            key,
            paths: checkPaths,
            issue: "not-discoverable-in-ui",
            nav: navPaths(role, access),
          });
        }
      }
    }

    if (gaps.length) {
      // eslint-disable-next-line no-console
      console.error(
        "Discoverability gaps (access granted, no UI path):\n" +
          gaps
            .map((g) => `  ${g.role} · ${g.key} → ${g.paths.join("|")} (nav: ${g.nav.join(", ")})`)
            .join("\n"),
      );
    }
    expect(gaps).toEqual([]);
  });

  it("shows Management whenever any hub feature key is granted", () => {
    const gaps = [];
    const managementGuard = TENANT_GUARDS.find((g) => g.path === "/management");

    for (const role of GYM_ROLES) {
      const access = EXPECTED_KEYS[role];
      const hubKeys = access.filter((key) => MANAGEMENT_ACCESS_KEYS.includes(key));
      if (!hubKeys.length) {
        expect(hasManagementAccess(user(role)), role).toBe(false);
        expect(navPaths(role, access), role).not.toContain("/management");
        continue;
      }
      if (!hasManagementAccess(user(role))) gaps.push({ role, issue: "hasManagementAccess-false", hubKeys });
      if (!navPaths(role, access).includes("/management")) gaps.push({ role, issue: "management-missing-from-nav", hubKeys });
      if (!canEnterRoute(user(role), managementGuard)) gaps.push({ role, issue: "cannot-enter-management", hubKeys });
    }

    expect(gaps).toEqual([]);
  });

  it("keeps Management hub card keys listed in MANAGEMENT_ACCESS_KEYS", () => {
    const missing = Object.keys(MANAGEMENT_CARD_BY_KEY).filter(
      (key) => !MANAGEMENT_ACCESS_KEYS.includes(key) && key !== "check_in",
    );
    // check_in is already in MANAGEMENT_ACCESS_KEYS for drop-ins; assert the rest.
    expect(MANAGEMENT_ACCESS_KEYS).toContain("check_in");
    expect(missing).toEqual([]);
  });

  it("shows Reports in the nav whenever the role can open the Reports hub", () => {
    const gaps = [];
    for (const role of GYM_ROLES) {
      const access = EXPECTED_KEYS[role];
      const u = user(role, access);
      const canOpenReports = hasReportsAccess(u, on);
      const inNav = navPaths(role, access).includes(REPORTS_HUB_PATH);
      if (canOpenReports && !inNav) gaps.push({ role, issue: "reports-missing-from-nav" });
      if (!canOpenReports && inNav) gaps.push({ role, issue: "reports-in-nav-without-access" });
    }
    expect(gaps).toEqual([]);
  });

  it("lists every openable report destination as a Reports hub card", () => {
    const gaps = [];
    for (const role of GYM_ROLES) {
      const access = EXPECTED_KEYS[role];
      const u = user(role, access);
      if (!hasReportsAccess(u, on)) {
        expect(reportCardsFor(u, on), role).toEqual([]);
        continue;
      }

      const cards = new Set(reportCardsFor(u, on));
      for (const path of REPORT_HUB_PATHS) {
        const openable = canOpen(role, access, path);
        if (openable && !cards.has(path)) {
          gaps.push({ role, path, issue: "openable-but-no-reports-card" });
        }
        if (!openable && cards.has(path)) {
          gaps.push({ role, path, issue: "card-shown-but-cannot-enter" });
        }
      }
    }

    if (gaps.length) {
      // eslint-disable-next-line no-console
      console.error(
        "Reports hub gaps:\n" +
          gaps.map((g) => `  ${g.role} · ${g.path} (${g.issue})`).join("\n"),
      );
    }
    expect(gaps).toEqual([]);
  });

  it("gives Accountant advanced analytics on the Reports hub by default", () => {
    const access = EXPECTED_KEYS.Accountant;
    expect(access).toContain("reports");
    const cards = reportCardsFor(user("Accountant", access), on);
    for (const path of [
      "/reports/executive",
      "/reports/churn",
      "/reports/forecast",
      "/reports/cohorts",
      "/reports/attendance",
      "/reports/funnel",
    ]) {
      expect(cards, path).toContain(path);
      expect(canOpen("Accountant", access, path), path).toBe(true);
    }
    expect(cards).not.toContain("/reports/guests");
    expect(cards).not.toContain("/reports/expired");
    expect(cards).not.toContain("/reports/imported");
  });
});
