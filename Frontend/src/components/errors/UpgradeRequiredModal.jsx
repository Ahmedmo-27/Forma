
import { ErrorModal } from "./ErrorModal";
import { useI18n } from "../../i18n/useI18n";

export function UpgradeRequiredModal({ isOpen, onClose, error }) {
  const { t } = useI18n();
  if (!isOpen) return null;

  const isLimit = error?.code === "PLAN_LIMIT_REACHED";
  const isOutsidePlan = error?.code === "FEATURE_NOT_IN_PLAN" || error?.code === "ROLE_NOT_IN_PLAN";
  const limitName = error?.details?.limit ? t(error.details.limit) : t("members");
  const current = error?.details?.current ?? "--";
  const max = error?.details?.max ?? "--";
  const feature = error?.details?.feature || error?.feature
    ? t(error.details?.feature || error.feature)
    : t("this feature");

  const title = isLimit
    ? t("Limit Reached")
    : isOutsidePlan
      ? t("Feature not available")
      : t("Not available");
  const message = isLimit
    ? t("You've reached the limit of {max} {limit} (currently using {current}). Remove unused records or contact platform support.", { max, limit: limitName, current })
    : isOutsidePlan
      ? t("The {feature} feature is not available for your gym. Contact your platform administrator if you need it enabled.", { feature })
      : t("This feature is not available for your gym. Contact your platform administrator if you need it enabled.");

  const primaryAction = {
    label: t("Contact Support"),
    onClick: () => {
      onClose();
    },
  };

  return (
    <ErrorModal
      isOpen={isOpen}
      onClose={onClose}
      error={error}
      title={title}
      message={message}
      severity="info"
      primaryAction={primaryAction}
      secondaryAction={{
        label: t("Close"),
        onClick: onClose,
      }}
    />
  );
}
