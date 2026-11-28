import {
  clearTenantBearer,
  getTenantBearer,
  isCrossSiteApi,
  setTenantBearer,
} from "./sessionBearer";

export const IMPERSONATION_META_KEY = "leap_impersonation_meta";
const CHANNEL_NAME = "leap_impersonation_sync";

function openChannel() {
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    return new BroadcastChannel(CHANNEL_NAME);
  } catch {
    return null;
  }
}

/** Clear cached tenant workspace state so switching gyms never leaks prior headers. */
export function clearTenantWorkspaceCache() {
  try {
    localStorage.removeItem("ff_user");
    localStorage.removeItem("ff_tenant_slug");
    localStorage.removeItem("ff_location_id");
  } catch {
    /* ignore storage errors */
  }
  clearTenantBearer();
}

export function clearImpersonationMeta() {
  try {
    localStorage.removeItem(IMPERSONATION_META_KEY);
  } catch {
    /* ignore */
  }
}

export function broadcastImpersonationExit() {
  clearImpersonationMeta();
  clearTenantWorkspaceCache();
  const ch = openChannel();
  if (!ch) return;
  try {
    ch.postMessage({ type: "exit" });
  } finally {
    ch.close();
  }
}

/**
 * Listen for impersonation exit (via BroadcastChannel or localStorage removal)
 * and respond to cross-site bearer requests when acting as the host tab.
 */
export function subscribeImpersonationHostSync({ onExit } = {}) {
  const ch = openChannel();
  const handleMessage = (event) => {
    const data = event?.data;
    if (!data) return;
    if (data.type === "exit") {
      clearImpersonationMeta();
      onExit?.();
    } else if (data.type === "request_bearer" && isCrossSiteApi()) {
      const token = getTenantBearer();
      if (token && ch) {
        ch.postMessage({ type: "bearer", token });
      }
    }
  };
  ch?.addEventListener("message", handleMessage);

  const handleStorage = (event) => {
    if (event.key === IMPERSONATION_META_KEY && !event.newValue) {
      onExit?.();
    }
  };
  window.addEventListener("storage", handleStorage);

  return () => {
    ch?.removeEventListener("message", handleMessage);
    ch?.close();
    window.removeEventListener("storage", handleStorage);
  };
}

/** Subscribe from the Gym Portal tab to exit when the Platform tab ends impersonation. */
export function subscribeImpersonationGuestExit(onExit) {
  const ch = openChannel();
  const handleMessage = (event) => {
    if (event?.data?.type === "exit") {
      onExit?.();
    }
  };
  ch?.addEventListener("message", handleMessage);

  const handleStorage = (event) => {
    if (event.key === IMPERSONATION_META_KEY && !event.newValue) {
      onExit?.();
    }
  };
  window.addEventListener("storage", handleStorage);

  return () => {
    ch?.removeEventListener("message", handleMessage);
    ch?.close();
    window.removeEventListener("storage", handleStorage);
  };
}

/**
 * On cross-site deployments where httpOnly cookies are blocked and a new tab
 * starts with an empty sessionStorage, briefly request the in-memory bearer
 * from the Platform Console tab before booting /users/me.
 */
export function syncCrossSiteImpersonationBearer(timeoutMs = 150) {
  if (!isCrossSiteApi() || getTenantBearer()) {
    return Promise.resolve(false);
  }
  const ch = openChannel();
  if (!ch) return Promise.resolve(false);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ch.removeEventListener("message", onMessage);
      ch.close();
      resolve(ok);
    };

    const onMessage = (event) => {
      if (event?.data?.type === "bearer" && event.data.token) {
        setTenantBearer(event.data.token);
        finish(true);
      }
    };

    const timer = setTimeout(() => finish(false), timeoutMs);
    ch.addEventListener("message", onMessage);
    ch.postMessage({ type: "request_bearer" });
  });
}
