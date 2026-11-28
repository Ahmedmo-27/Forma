import toast, { Toaster as HotToaster } from "react-hot-toast";
import { createPortal } from "react-dom";
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from "lucide-react";

export function PlatformToaster() {
  // Portal to body so fixed toast coords are viewport-relative, not trapped
  // by the platform shell's overflow/stacking context.
  return createPortal(
    <HotToaster
      position="bottom-right"
      containerStyle={{ zIndex: 10000 }}
      toastOptions={{
        duration: 4000,
        style: {
          background: "var(--platform-surface-raised)",
          color: "var(--platform-text-primary)",
          border: "1px solid var(--platform-border)",
          boxShadow: "var(--platform-shadow-popover)",
          borderRadius: "var(--platform-radius-lg)",
          fontSize: "12px",
          padding: "10px 14px",
          fontFamily: "inherit",
        },
      }}
    />,
    document.body
  );
}

function dismissToast(id) {
  // dismiss starts the exit animation; remove guarantees the node leaves the DOM
  // even when hover-pause or custom content stalls the default cleanup path.
  toast.dismiss(id);
  toast.remove(id);
}

function ToastMessage({ t, icon: Icon, iconClass, message }) {
  return (
    <div
      className="flex items-start gap-2.5"
      style={{
        opacity: t.visible ? 1 : 0,
        transition: "opacity 120ms ease",
        pointerEvents: "auto",
      }}
    >
      <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconClass}`} />
      <div className="flex-1 text-xs text-[var(--platform-text-primary)]">{message}</div>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dismissToast(t.id);
        }}
        aria-label="Dismiss notification"
        className="inline-flex items-center justify-center min-w-6 min-h-6 text-[var(--platform-text-muted)] hover:text-[var(--platform-text-primary)] rounded cursor-pointer"
      >
        <X className="w-3.5 h-3.5 pointer-events-none" />
      </button>
    </div>
  );
}

function showToast(Icon, iconClass, message, options = {}) {
  return toast.custom(
    (t) => (
      <div
        style={{
          background: "var(--platform-surface-raised)",
          color: "var(--platform-text-primary)",
          border: "1px solid var(--platform-border)",
          boxShadow: "var(--platform-shadow-popover)",
          borderRadius: "var(--platform-radius-lg)",
          fontSize: "12px",
          padding: "10px 14px",
          fontFamily: "inherit",
          maxWidth: 360,
          pointerEvents: "auto",
        }}
      >
        <ToastMessage t={t} icon={Icon} iconClass={iconClass} message={message} />
      </div>
    ),
    { duration: 4000, ...options }
  );
}

export const platformToast = {
  success: (message, options = {}) =>
    showToast(CheckCircle2, "text-[var(--platform-success)]", message, options),

  error: (message, options = {}) =>
    showToast(AlertCircle, "text-[var(--platform-danger)]", message, options),

  warning: (message, options = {}) =>
    showToast(AlertTriangle, "text-[var(--platform-warning)]", message, options),

  info: (message, options = {}) =>
    showToast(Info, "text-[var(--platform-info)]", message, options),
};
