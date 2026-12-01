/**
 * Helpers for plan entitlement kind (feature vs whole module) and
 * "close to opening a whole module" progress in admin open/close UIs.
 *
 * Kind / moduleGroup come from GET /features (merged from featureRegistry).
 */

export function entitlementKindOf(feat) {
  if (!feat) return "feature";
  return feat.entitlementKind || feat.kind || "feature";
}

export function isWholeModule(feat) {
  return entitlementKindOf(feat) === "module";
}

export function moduleGroupIdOf(feat) {
  return feat?.moduleGroup || null;
}

/**
 * Build progress rows for every module family represented in `features`.
 * `enabledKeys` is the currently selected / effective entitlement key list.
 */
export function buildModuleGroupProgress(features = [], enabledKeys = []) {
  const enabledSet = new Set(enabledKeys);
  const byGroup = new Map();

  for (const feat of features) {
    const groupId = moduleGroupIdOf(feat);
    if (!groupId) continue;
    if (!byGroup.has(groupId)) {
      byGroup.set(groupId, {
        groupId,
        name: feat.moduleGroupName || groupId,
        keys: [],
      });
    }
    byGroup.get(groupId).keys.push(feat.key);
  }

  return [...byGroup.values()]
    .map((group) => {
      const enabled = group.keys.filter((key) => enabledSet.has(key));
      const missingKeys = group.keys.filter((key) => !enabledSet.has(key));
      const total = group.keys.length;
      const ratio = total === 0 ? 0 : enabled.length / total;
      const complete = missingKeys.length === 0 && total > 0;
      const nearComplete =
        total >= 2 &&
        !complete &&
        enabled.length >= 2 &&
        (missingKeys.length === 1 || ratio >= 2 / 3);

      return {
        groupId: group.groupId,
        name: group.name,
        total,
        enabled: enabled.length,
        missingKeys,
        ratio,
        complete,
        nearComplete,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getNearCompleteModuleGroups(features = [], enabledKeys = []) {
  return buildModuleGroupProgress(features, enabledKeys).filter((row) => row.nearComplete);
}

/** Sort features: by module group name, modules first within a group, then name. */
export function sortEntitlements(features = []) {
  return [...features].sort((left, right) => {
    const leftGroup = left.moduleGroupName || left.moduleGroup || left.category || "";
    const rightGroup = right.moduleGroupName || right.moduleGroup || right.category || "";
    if (leftGroup !== rightGroup) return String(leftGroup).localeCompare(String(rightGroup));
    const leftKind = entitlementKindOf(left) === "module" ? 0 : 1;
    const rightKind = entitlementKindOf(right) === "module" ? 0 : 1;
    if (leftKind !== rightKind) return leftKind - rightKind;
    return String(left.name || left.key).localeCompare(String(right.name || right.key));
  });
}
