import { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/utils/cn";
import { useFloatingPosition } from "../lib/utils/useFloatingPosition";

export function Popover({
  trigger,
  content,
  align = "start", // start | end | center
  className = "",
  isOpen: controlledIsOpen,
  onOpenChange,
}) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const isControlled = controlledIsOpen !== undefined;
  const isOpen = isControlled ? controlledIsOpen : internalIsOpen;

  const triggerRef = useRef(null);
  const popoverRef = useRef(null);

  const close = useCallback(() => {
    if (!isControlled) setInternalIsOpen(false);
    onOpenChange?.(false);
  }, [isControlled, onOpenChange]);

  const { coords, prepareOpen } = useFloatingPosition({
    open: isOpen,
    triggerRef,
    floatingRef: popoverRef,
    align,
    estimatedWidth: 180,
    estimatedHeight: 150,
    onTriggerOutOfView: close,
  });

  const toggle = (e) => {
    e?.stopPropagation?.();
    if (isOpen) {
      close();
      return;
    }
    prepareOpen();
    if (!isControlled) setInternalIsOpen(true);
    onOpenChange?.(true);
  };

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(e) {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(e.target) &&
        popoverRef.current &&
        !popoverRef.current.contains(e.target)
      ) {
        close();
      }
    }

    function handleKeyDown(e) {
      if (e.key === "Escape") {
        close();
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, close]);

  return (
    <>
      <div ref={triggerRef} onClick={toggle} className="inline-flex cursor-pointer">
        {trigger}
      </div>

      {isOpen &&
        coords &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              maxHeight: coords.maxHeight,
              overflowY: "auto",
              zIndex: 9999,
              boxShadow: "var(--platform-shadow-popover)",
            }}
            className={cn(
              "rounded-[var(--platform-radius-lg)] p-3",
              "bg-[var(--platform-surface-raised)] border border-[var(--platform-border)] text-[var(--platform-text-primary)] text-xs",
              "floating-fade",
              className
            )}
            onClick={(e) => e.stopPropagation()}
          >
            {typeof content === "function" ? content({ close }) : content}
          </div>,
          document.body
        )}
    </>
  );
}
