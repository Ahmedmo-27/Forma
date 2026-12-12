import { useState, useEffect } from "react";
import { WifiOff, Wifi } from "lucide-react";
// Rendered beside the routes, outside LanguageProvider: read the active language directly.
import { tActive as t } from "../../i18n/translate.js";

export function OfflineBanner() {
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [justReconnected, setJustReconnected] = useState(false);

  useEffect(() => {
    let timer;
    function handleOnline() {
      setIsOffline(false);
      setJustReconnected(true);
      clearTimeout(timer);
      timer = setTimeout(() => setJustReconnected(false), 3000);
    }

    function handleOffline() {
      clearTimeout(timer);
      setIsOffline(true);
      setJustReconnected(false);
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      clearTimeout(timer);
    };
  }, []);

  if (!isOffline && !justReconnected) return null;

  if (justReconnected) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed top-0 start-0 end-0 z-[1000] bg-emerald-600 text-white text-xs font-semibold py-1.5 px-4 text-center flex items-center justify-center gap-2 shadow-sm transition-all duration-300"
      >
        <Wifi className="w-3.5 h-3.5" />
        {t("Connection restored. You are back online.")}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-0 start-0 end-0 z-[1000] bg-amber-600 text-white text-xs font-semibold py-1.5 px-4 text-center flex items-center justify-center gap-2 shadow-sm animate-pulse"
    >
      <WifiOff className="w-3.5 h-3.5" />
      {t("You are offline. Changes can't be saved until the connection is back.")}
    </div>
  );
}
