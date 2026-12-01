import { Callout, Badge, Button } from "../ui";
import { getNearCompleteModuleGroups } from "../lib/entitlementMeta";

/**
 * When many sibling features of a module family are enabled, hint that the
 * admin is close to opening the whole module — with an optional one-click
 * "Open remaining" action.
 */
export default function ModuleProgressHints({
  features = [],
  enabledKeys = [],
  onEnableKeys,
  className = "",
}) {
  const near = getNearCompleteModuleGroups(features, enabledKeys);
  if (!near.length) return null;

  return (
    <div className={`space-y-2 ${className}`}>
      {near.map((row) => (
        <Callout key={row.groupId} variant="warning" className="text-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-1.5 flex-wrap font-medium">
                <span>Close to opening whole module:</span>
                <Badge variant="accent" size="xs">
                  {row.name}
                </Badge>
                <span className="font-mono text-[10px] opacity-80">
                  {row.enabled}/{row.total} enabled
                </span>
              </div>
              <p className="text-[11px] opacity-90">
                Missing {row.missingKeys.length === 1 ? "key" : "keys"}:{" "}
                <span className="font-mono">{row.missingKeys.join(", ")}</span>
              </p>
            </div>
            {typeof onEnableKeys === "function" ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => onEnableKeys(row.missingKeys)}
              >
                Open remaining
              </Button>
            ) : null}
          </div>
        </Callout>
      ))}
    </div>
  );
}
