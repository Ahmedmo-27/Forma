import { useCallback, useLayoutEffect, useRef, useState } from "react";

/**
 * Compute fixed-viewport coords for a floating panel anchored to a trigger.
 * Returns null when the trigger cannot be measured yet.
 */
export function computeFloatingCoords({
  triggerEl,
  floatingEl,
  align = "start", // start | end | center
  gap = 6,
  padding = 8,
  estimatedWidth = 216,
  estimatedHeight = 220,
  matchTriggerWidth = false,
}) {
  if (!triggerEl) return null;

  const triggerRect = triggerEl.getBoundingClientRect();
  if (
    triggerRect.width === 0 &&
    triggerRect.height === 0 &&
    triggerRect.top === 0 &&
    triggerRect.left === 0
  ) {
    return null;
  }

  const width = matchTriggerWidth
    ? triggerRect.width
    : floatingEl?.offsetWidth || estimatedWidth;
  const naturalHeight = floatingEl?.offsetHeight || estimatedHeight;

  // The phone keyboard shrinks the visual viewport, not window.innerHeight.
  const vv = window.visualViewport;
  const viewTop = vv ? vv.offsetTop : 0;
  const viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const spaceBelow = Math.max(0, viewBottom - triggerRect.bottom - gap - padding);
  const spaceAbove = Math.max(0, triggerRect.top - viewTop - gap - padding);
  const openAbove = spaceBelow < Math.min(naturalHeight, 120) && spaceAbove > spaceBelow;

  const available = openAbove ? spaceAbove : spaceBelow;
  const maxHeight = Math.max(96, Math.min(naturalHeight, available || naturalHeight));
  const heightForPlacement = floatingEl
    ? Math.min(floatingEl.offsetHeight, maxHeight)
    : Math.min(naturalHeight, maxHeight);

  let top;
  if (openAbove) {
    top = Math.max(viewTop + padding, triggerRect.top - gap - heightForPlacement);
  } else {
    top = triggerRect.bottom + gap;
    if (top + heightForPlacement > viewBottom - padding) {
      top = Math.max(viewTop + padding, viewBottom - padding - heightForPlacement);
    }
  }

  let left;
  if (align === "end") {
    left = triggerRect.right - width;
  } else if (align === "center") {
    left = triggerRect.left + triggerRect.width / 2 - width / 2;
  } else {
    left = triggerRect.left;
  }

  if (left + width > window.innerWidth - padding) {
    left = window.innerWidth - width - padding;
  }
  if (left < padding) {
    left = padding;
  }

  return {
    top,
    left,
    width: matchTriggerWidth ? triggerRect.width : undefined,
    maxHeight,
  };
}

/**
 * Anchor floating UI to a trigger.
 *
 * Important: coords are computed from the trigger *before* the portal mounts,
 * so the panel never exists at (0,0). A second pass refines using the real
 * floating size after layout.
 */
export function useFloatingPosition({
  open,
  triggerRef,
  floatingRef,
  align = "start",
  gap = 6,
  estimatedWidth = 216,
  estimatedHeight = 220,
  matchTriggerWidth = false,
  onTriggerOutOfView,
}) {
  const [coords, setCoords] = useState(null);
  const onOutOfViewRef = useRef(onTriggerOutOfView);
  onOutOfViewRef.current = onTriggerOutOfView;

  const measure = useCallback(
    (floatingEl) => {
      if (!triggerRef.current) return null;

      if (onOutOfViewRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > window.innerHeight) {
          onOutOfViewRef.current();
          return null;
        }
      }

      return computeFloatingCoords({
        triggerEl: triggerRef.current,
        floatingEl: floatingEl || floatingRef?.current,
        align,
        gap,
        estimatedWidth,
        estimatedHeight,
        matchTriggerWidth,
      });
    },
    [align, estimatedHeight, estimatedWidth, floatingRef, gap, matchTriggerWidth, triggerRef]
  );

  /** Call from the open click handler so the first painted frame is already anchored. */
  const prepareOpen = useCallback(() => {
    const next = measure(null);
    setCoords(next);
    return next;
  }, [measure]);

  const updatePosition = useCallback(() => {
    const next = measure(floatingRef?.current);
    if (next) setCoords(next);
  }, [floatingRef, measure]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return undefined;
    }

    // If open was toggled without prepareOpen, measure now (still before paint).
    setCoords((prev) => prev || measure(null));

    const raf = window.requestAnimationFrame(() => {
      updatePosition();
    });

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updatePosition);
    vv?.addEventListener("scroll", updatePosition);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      vv?.removeEventListener("resize", updatePosition);
      vv?.removeEventListener("scroll", updatePosition);
    };
  }, [open, measure, updatePosition]);

  return { coords, updatePosition, prepareOpen };
}
