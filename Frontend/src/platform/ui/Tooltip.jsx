import { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/utils/cn";

export function Tooltip({
  content,
  children,
  side = "top", // top | bottom | left | right
  delay = 200,
  className = "",
}) {
  const [isVisible, setIsVisible] = useState(false);
  const [coords, setCoords] = useState(null);
  const timeoutRef = useRef(null);
  const triggerRef = useRef(null);
  const tipRef = useRef(null);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const triggerRect = triggerRef.current.getBoundingClientRect();
    const tipEl = tipRef.current;
    const tipWidth = tipEl?.offsetWidth || 120;
    const tipHeight = tipEl?.offsetHeight || 28;
    const gap = 6;
    const padding = 8;

    let top;
    let left;

    if (side === "bottom") {
      top = triggerRect.bottom + gap;
      left = triggerRect.left + triggerRect.width / 2 - tipWidth / 2;
    } else if (side === "left") {
      top = triggerRect.top + triggerRect.height / 2 - tipHeight / 2;
      left = triggerRect.left - tipWidth - gap;
    } else if (side === "right") {
      top = triggerRect.top + triggerRect.height / 2 - tipHeight / 2;
      left = triggerRect.right + gap;
    } else {
      top = triggerRect.top - tipHeight - gap;
      left = triggerRect.left + triggerRect.width / 2 - tipWidth / 2;
    }

    if (left + tipWidth > window.innerWidth - padding) {
      left = window.innerWidth - tipWidth - padding;
    }
    if (left < padding) left = padding;
    if (top + tipHeight > window.innerHeight - padding) {
      top = window.innerHeight - tipHeight - padding;
    }
    if (top < padding) top = padding;

    setCoords({ top, left });
  }, [side]);

  const show = () => {
    timeoutRef.current = setTimeout(() => {
      // Measure from trigger before first paint of the tip.
      if (triggerRef.current) {
        const triggerRect = triggerRef.current.getBoundingClientRect();
        setCoords({
          top: side === "bottom" ? triggerRect.bottom + 6 : triggerRect.top - 34,
          left: triggerRect.left + triggerRect.width / 2 - 60,
        });
      }
      setIsVisible(true);
    }, delay);
  };

  const hide = () => {
    clearTimeout(timeoutRef.current);
    setIsVisible(false);
    setCoords(null);
  };

  useLayoutEffect(() => {
    if (!isVisible) return undefined;
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [isVisible, updatePosition]);

  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === "Escape") hide();
    }
    if (isVisible) {
      document.addEventListener("keydown", handleKeyDown);
      return () => document.removeEventListener("keydown", handleKeyDown);
    }
  }, [isVisible]);

  useEffect(() => () => clearTimeout(timeoutRef.current), []);

  if (!content) return children;

  return (
    <>
      <div
        ref={triggerRef}
        className="relative inline-flex"
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
      >
        {children}
      </div>
      {isVisible &&
        coords &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            className={cn(
              "px-2 py-1 text-[11px] font-medium leading-tight rounded-[var(--platform-radius-sm)] whitespace-nowrap pointer-events-none select-none",
              "bg-[var(--platform-surface-raised)] text-[var(--platform-text-primary)] border border-[var(--platform-border)]",
              "floating-fade",
              className
            )}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              zIndex: 10000,
              boxShadow: "var(--platform-shadow-popover)",
            }}
          >
            {content}
          </div>,
          document.body
        )}
    </>
  );
}
