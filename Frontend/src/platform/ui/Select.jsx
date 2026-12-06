import {
  Children,
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "../lib/utils/cn";
import { useFloatingPosition } from "../lib/utils/useFloatingPosition";

function parseOptions(children, optionsProp) {
  if (Array.isArray(optionsProp) && optionsProp.length) {
    return optionsProp.map((opt) => {
      if (opt == null || typeof opt !== "object") {
        return { value: String(opt ?? ""), label: String(opt ?? ""), disabled: false };
      }
      return {
        value: String(opt.value ?? ""),
        label: String(opt.label ?? opt.value ?? ""),
        disabled: Boolean(opt.disabled),
      };
    });
  }

  const parsed = [];
  Children.forEach(children, (child) => {
    if (!child || typeof child === "string" || typeof child === "number") return;

    if (child.type === "optgroup") {
      Children.forEach(child.props?.children, (opt) => {
        if (!opt || opt.type !== "option") return;
        const p = opt.props ?? {};
        const labelText =
          typeof p.children === "string"
            ? p.children
            : Children.toArray(p.children).join("");
        parsed.push({
          value: String(p.value ?? ""),
          label: labelText || String(p.value ?? ""),
          disabled: Boolean(p.disabled),
        });
      });
      return;
    }

    if (child.type !== "option" && child.props?.value === undefined) return;
    const p = child.props ?? {};
    const labelText =
      typeof p.children === "string"
        ? p.children
        : Children.toArray(p.children).join("");
    parsed.push({
      value: String(p.value ?? ""),
      label: labelText || String(p.value ?? ""),
      disabled: Boolean(p.disabled),
    });
  });
  return parsed;
}

function fireChange(onChange, value, name) {
  onChange?.({ target: { value, name }, currentTarget: { value, name } });
}

/**
 * Searchable select that keeps a native-select-like API
 * (`value` / `onChange(e)`, `<option>` children or `options` prop).
 */
export const Select = forwardRef(function Select(
  {
    className = "",
    label,
    options: optionsProp,
    children,
    error,
    helperText,
    required = false,
    id,
    name,
    disabled = false,
    placeholder,
    value,
    defaultValue,
    onChange,
    onBlur,
    searchPlaceholder = "Search…",
    "aria-label": ariaLabel,
  },
  ref
) {
  const reactId = useId();
  const selectId = id || (label ? label.toLowerCase().replace(/\s+/g, "-") : reactId);

  const options = useMemo(
    () => parseOptions(children, optionsProp),
    [children, optionsProp]
  );

  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(() =>
    String(defaultValue ?? "")
  );
  const stringValue = String(isControlled ? value ?? "" : internalValue);

  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const searchRef = useRef(null);
  const listRef = useRef(null);

  const close = useCallback(() => {
    setIsOpen(false);
    setSearch("");
  }, []);

  const { coords, prepareOpen } = useFloatingPosition({
    open: isOpen && !disabled,
    triggerRef,
    floatingRef: panelRef,
    align: "start",
    gap: 4,
    estimatedWidth: 240,
    estimatedHeight: 280,
    matchTriggerWidth: true,
    onTriggerOutOfView: close,
  });

  const openMenu = useCallback(() => {
    if (disabled) return;
    prepareOpen();
    setIsOpen(true);
  }, [disabled, prepareOpen]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === stringValue) || null,
    [options, stringValue]
  );

  const emptyPlaceholder =
    placeholder ||
    options.find((o) => o.value === "" && !selectedOption)?.label ||
    "Select…";

  const listOptions = useMemo(
    () => options.filter((opt) => !(opt.value === "" && !opt.label)),
    [options]
  );

  const filteredOptions = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return listOptions;
    return listOptions.filter((opt) => {
      const lbl = (opt.label || "").toLowerCase();
      const val = (opt.value || "").toLowerCase();
      return lbl.includes(term) || val.includes(term);
    });
  }, [listOptions, search]);

  useEffect(() => {
    if (!isOpen) return undefined;

    function handleClickOutside(e) {
      const inTrigger = triggerRef.current?.contains(e.target);
      const inPanel = panelRef.current?.contains(e.target);
      if (!inTrigger && !inPanel) close();
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen, close]);

  useEffect(() => {
    if (!isOpen) return;
    setHighlightedIndex(0);
    const t = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const active = listRef.current.querySelector('[data-highlighted="true"]');
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ block: "nearest" });
    }
  }, [isOpen, highlightedIndex, filteredOptions]);

  const commit = (nextValue) => {
    if (!isControlled) setInternalValue(nextValue);
    fireChange(onChange, nextValue, name);
    setIsOpen(false);
    setSearch("");
  };

  const handleKeyDown = (e) => {
    if (disabled) return;

    if (!isOpen) {
      if (e.key === "Enter" || e.key === "ArrowDown" || e.key === " ") {
        e.preventDefault();
        openMenu();
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filteredOptions.length ? (prev < filteredOptions.length - 1 ? prev + 1 : 0) : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filteredOptions.length ? (prev > 0 ? prev - 1 : filteredOptions.length - 1) : 0
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = filteredOptions[highlightedIndex];
      if (chosen && !chosen.disabled) commit(chosen.value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setIsOpen(false);
      setSearch("");
    }
  };

  const displayLabel = selectedOption
    ? selectedOption.label
    : stringValue
      ? stringValue
      : emptyPlaceholder;
  const showingPlaceholder = !selectedOption;

  const setTriggerRefs = useCallback(
    (node) => {
      triggerRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref]
  );

  return (
    <div
      ref={containerRef}
      className={cn("w-full space-y-1.5 text-left relative", className)}
    >
      {label && (
        <label
          htmlFor={selectId}
          className="block text-xs font-medium text-[var(--platform-text-secondary)] select-none"
        >
          {label} {required && <span className="text-[var(--platform-danger)]">*</span>}
        </label>
      )}

      <div
        id={selectId}
        ref={setTriggerRefs}
        role="combobox"
        tabIndex={disabled ? -1 : 0}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-invalid={Boolean(error)}
        aria-required={required || undefined}
        aria-label={ariaLabel || (typeof label === "string" ? label : undefined)}
        aria-disabled={disabled || undefined}
        onClick={() => {
          if (disabled) return;
          if (isOpen) close();
          else openMenu();
        }}
        onKeyDown={handleKeyDown}
        onBlur={onBlur}
        className={cn(
          "relative w-full h-[var(--platform-input-h)] pl-3 pr-12 text-xs rounded-[var(--platform-radius-md)] flex items-center cursor-pointer select-none",
          "bg-[var(--platform-surface)] text-[var(--platform-text-primary)]",
          "border border-[var(--platform-border-strong)] transition-all duration-150 outline-none",
          "focus-visible:border-[var(--platform-accent)] focus-visible:ring-2 focus-visible:ring-[var(--platform-accent)]/20",
          disabled && "opacity-50 cursor-not-allowed bg-[var(--platform-surface-subtle)]",
          error && "border-[var(--platform-danger)] focus-visible:border-[var(--platform-danger)]",
          showingPlaceholder && "text-[var(--platform-text-muted)]"
        )}
      >
        <span className="truncate">{displayLabel}</span>
        <div className="absolute right-2.5 flex items-center gap-1 pointer-events-none text-[var(--platform-text-muted)]">
          <Search className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />
          <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", isOpen && "rotate-180")} />
        </div>
      </div>

      {/* Keep name for form semantics without using a native select */}
      {name ? <input type="hidden" name={name} value={stringValue} readOnly /> : null}

      {isOpen &&
        !disabled &&
        coords &&
        createPortal(
          <div
            ref={panelRef}
            className={cn(
              "rounded-[var(--platform-radius-lg)] bg-[var(--platform-surface-raised)] border border-[var(--platform-border)] p-1.5 overflow-hidden",
              "floating-fade"
            )}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
              zIndex: 9999,
              boxShadow: "var(--platform-shadow-popover)",
            }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="relative px-1 pb-1.5 border-b border-[var(--platform-border-subtle)]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--platform-text-muted)] pointer-events-none" />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setHighlightedIndex(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="w-full h-7 pl-7 pr-2 text-xs rounded-[var(--platform-radius-sm)] bg-[var(--platform-surface-subtle)] text-[var(--platform-text-primary)] outline-none border border-transparent focus:border-[var(--platform-accent)]"
              />
            </div>

            <div ref={listRef} role="listbox" className="max-h-52 overflow-y-auto pt-1 space-y-0.5">
              {filteredOptions.length === 0 ? (
                <div className="py-4 text-center text-xs text-[var(--platform-text-muted)]">
                  No matching options.
                </div>
              ) : (
                filteredOptions.map((opt, index) => {
                  const isSelected = opt.value === stringValue;
                  const isHighlighted = index === highlightedIndex;

                  return (
                    <div
                      key={`${opt.value}-${index}`}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={opt.disabled || undefined}
                      data-highlighted={isHighlighted ? "true" : undefined}
                      onClick={() => {
                        if (opt.disabled) return;
                        commit(opt.value);
                      }}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      className={cn(
                        "flex items-center justify-between px-2.5 py-1.5 text-xs rounded-[var(--platform-radius-sm)] select-none transition-colors",
                        opt.disabled
                          ? "opacity-50 cursor-not-allowed text-[var(--platform-text-muted)]"
                          : "cursor-pointer",
                        isHighlighted && !opt.disabled
                          ? "bg-[var(--platform-surface-subtle)] text-[var(--platform-text-primary)]"
                          : "text-[var(--platform-text-secondary)]",
                        isSelected && "font-semibold text-[var(--platform-accent)]"
                      )}
                    >
                      <span className="truncate">{opt.label}</span>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-[var(--platform-accent)] shrink-0 ml-2" />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}

      {error ? (
        <p className="text-[11px] text-[var(--platform-danger)] font-medium">{error}</p>
      ) : helperText ? (
        <p className="text-[11px] text-[var(--platform-text-muted)]">{helperText}</p>
      ) : null}
    </div>
  );
});
