import { Badge } from "../ui";
import { Boxes, Puzzle } from "lucide-react";
import { entitlementKindOf, isWholeModule } from "../lib/entitlementMeta";

/**
 * Shows whether an entitlement opens a whole module or a single feature/capability.
 */
export default function EntitlementKindBadge({ feature, size = "xs", className = "" }) {
  const kind = entitlementKindOf(feature);
  const whole = isWholeModule(feature) || kind === "module";

  if (whole) {
    return (
      <Badge
        variant="accent"
        size={size}
        className={`inline-flex items-center gap-0.5 ${className}`}
        title="Opens an entire product module (all surfaces listed under Controls)"
      >
        <Boxes className="w-2.5 h-2.5" />
        Whole module
      </Badge>
    );
  }

  return (
    <Badge
      variant="neutral"
      size={size}
      className={`inline-flex items-center gap-0.5 ${className}`}
      title="Opens a single capability / feature"
    >
      <Puzzle className="w-2.5 h-2.5" />
      Feature
    </Badge>
  );
}
