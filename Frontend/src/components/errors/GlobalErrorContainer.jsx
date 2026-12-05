import { useState, useEffect } from "react";
import { subscribeErrorEvents } from "../../lib/errorBus";
import { shouldEmitAuthErrorModal } from "../../lib/authErrorGate";
import { ErrorModal } from "./ErrorModal";
import { UpgradeRequiredModal } from "./UpgradeRequiredModal";
import { SessionExpiredModal } from "./SessionExpiredModal";
import { RateLimitedModal } from "./RateLimitedModal";
import { ConflictModal } from "./ConflictModal";
import { ImportErrorsModal } from "./ImportErrorsModal";
import { PaymentFailedModal } from "./PaymentFailedModal";
import { OfflineBanner } from "./OfflineBanner";
import { GlobalStatusBanner } from "./GlobalStatusBanner";
import { useI18n } from "../../i18n/useI18n";
import { broadcastImpersonationExit } from "../../lib/impersonationSync";

export function GlobalErrorContainer() {
  const { t } = useI18n();
  const [activeModal, setActiveModal] = useState(null); // { type, error, options }
  const [persistentStatus, setPersistentStatus] = useState(null); // { type, message }

  useEffect(() => {
    const unsubscribe = subscribeErrorEvents(({ error, options }) => {
      if (!error || error.isCancelled) return;

      const code = error.code;
      if (String(code || "").startsWith("AUTH_") && !shouldEmitAuthErrorModal(code)) {
        return;
      }

      // 1. Persistent Banner States
      if (code === "TENANT_SUSPENDED" || code === "SUBSCRIPTION_PAST_DUE" || code === "MAINTENANCE_MODE") {
        setPersistentStatus({
          type: code,
          message: error.message,
        });
      }

      // 2. Specialized Modals
      // FEATURE_NOT_IN_PLAN / ROLE_NOT_IN_PLAN are silent — FeatureGate owns that UX.
      if (code === "PLAN_LIMIT_REACHED") {
        setActiveModal({ type: "upgrade", error, options });
      } else if (code === "IMPERSONATION_READ_ONLY") {
        setActiveModal({ type: "impersonation_read_only", error, options });
      } else if (code === "IMPERSONATION_EXPIRED") {
        setActiveModal({ type: "impersonation_expired", error, options });
      } else if (
        code === "AUTH_TOKEN_EXPIRED" ||
        code === "AUTH_SESSION_REVOKED" ||
        code === "AUTH_TOKEN_INVALID" ||
        code === "AUTH_WRONG_AUDIENCE"
      ) {
        // Missing/invalid token is a session problem — never a red "System Error".
        setActiveModal({ type: "session", error, options });
      } else if (code === "RATE_LIMITED" || code === "AUTH_ACCOUNT_LOCKED") {
        setActiveModal({ type: "ratelimit", error, options });
      } else if (code === "VERSION_CONFLICT") {
        setActiveModal({ type: "conflict", error, options });
      } else if (code === "IMPORT_ROW_ERRORS") {
        setActiveModal({ type: "import", error, options });
      } else if (code.startsWith("BILLING_PAYMENT_FAILED") || code === "BILLING_SEATS_SOLD_OUT") {
        setActiveModal({ type: "payment", error, options });
      } else if (code === "AUTH_FORBIDDEN") {
        // Permission denied — go back / dismiss; do not reload the forbidden page.
        setActiveModal({ type: "forbidden", error, options });
      } else if (error.status >= 500 || options.modal) {
        // Generic 500 / unexpected operational error
        setActiveModal({ type: "generic", error, options });
      }
    });

    return () => unsubscribe();
  }, []);

  const closeModal = () => setActiveModal(null);

  return (
    <>
      <OfflineBanner />

      {persistentStatus && (
        <GlobalStatusBanner
          statusType={persistentStatus.type}
          message={persistentStatus.message}
          onAction={() => {
            if (persistentStatus.type === "MAINTENANCE_MODE") {
              window.location.reload();
            } else {
              window.location.href = "/settings";
            }
          }}
        />
      )}

      {activeModal?.type === "upgrade" && (
        <UpgradeRequiredModal
          isOpen={true}
          onClose={closeModal}
          error={activeModal.error}
        />
      )}

      {activeModal?.type === "session" && (
        <SessionExpiredModal
          isOpen={true}
          onClose={closeModal}
          onLoginSuccess={closeModal}
          error={activeModal.error}
        />
      )}

      {activeModal?.type === "ratelimit" && (
        <RateLimitedModal
          isOpen={true}
          onClose={closeModal}
          error={activeModal.error}
        />
      )}

      {activeModal?.type === "conflict" && (
        <ConflictModal
          isOpen={true}
          onClose={closeModal}
          onReload={() => window.location.reload()}
        />
      )}

      {activeModal?.type === "import" && (
        <ImportErrorsModal
          isOpen={true}
          onClose={closeModal}
          errors={activeModal.error?.details?.errors || []}
          totalCount={activeModal.error?.details?.total || 0}
        />
      )}

      {activeModal?.type === "payment" && (
        <PaymentFailedModal
          isOpen={true}
          onClose={closeModal}
          error={activeModal.error}
        />
      )}

      {activeModal?.type === "impersonation_read_only" && (
        <ErrorModal
          isOpen={true}
          onClose={closeModal}
          error={activeModal.error}
          severity="info"
          primaryAction={{
            label: t("Understood"),
            onClick: closeModal,
          }}
        />
      )}

      {activeModal?.type === "impersonation_expired" && (
        <ErrorModal
          isOpen={true}
          onClose={closeModal}
          error={activeModal.error}
          severity="warning"
          preventClose={true}
          primaryAction={{
            label: t("Back to Platform"),
            onClick: () => {
              broadcastImpersonationExit();
              closeModal();
              window.location.href = "/platform/support";
            },
          }}
        />
      )}

      {activeModal?.type === "forbidden" && (
        <ErrorModal
          isOpen={true}
          onClose={closeModal}
          error={activeModal.error}
          severity="warning"
          title={t("Permission Denied")}
          message={t("You do not have the required permissions to access this feature.")}
          primaryAction={{
            label: t("Go Back"),
            onClick: () => {
              closeModal();
              if (window.history.length > 1) window.history.back();
              else window.location.assign("/");
            },
          }}
          secondaryAction={{
            label: t("Dismiss"),
            onClick: closeModal,
          }}
        />
      )}

      {activeModal?.type === "generic" && (
        <ErrorModal
          isOpen={true}
          onClose={closeModal}
          error={activeModal.error}
          severity="critical"
          primaryAction={{
            label: t("Try Again"),
            onClick: () => {
              closeModal();
              window.location.reload();
            },
          }}
          secondaryAction={{
            label: t("Dismiss"),
            onClick: closeModal,
          }}
        />
      )}
    </>
  );
}

export default GlobalErrorContainer;
