import React, {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

export interface TooltipProps {
  content: string;
  shortcut?: string;
  disabled?: boolean;
  children: React.ReactElement;
}

const SHOW_DELAY_MS = 180;
const VIEWPORT_MARGIN_PX = 8;
const OFFSET_PX = 8;

type TooltipTriggerProps = {
  ref?: React.Ref<HTMLElement>;
  "aria-describedby"?: string;
  onMouseEnter?: React.MouseEventHandler<HTMLElement>;
  onMouseLeave?: React.MouseEventHandler<HTMLElement>;
  onFocus?: React.FocusEventHandler<HTMLElement>;
  onBlur?: React.FocusEventHandler<HTMLElement>;
  onClick?: React.MouseEventHandler<HTMLElement>;
};

interface TooltipPosition {
  top: number;
  left: number;
}

export function getRootZoomFactor(): number {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return 1;
  }
  const root = document.documentElement;
  const computed = window.getComputedStyle(root).zoom;
  const raw =
    computed && computed !== "normal" ? computed : root.style.zoom;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  shortcut,
  disabled = false,
  children,
}) => {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<TooltipPosition | null>(null);
  const timerRef = useRef<number | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
    setPosition(null);
  }, [clearTimer]);

  const scheduleShow = useCallback(() => {
    if (disabled || content.trim().length === 0) return;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setOpen(true);
    }, SHOW_DELAY_MS);
  }, [clearTimer, content, disabled]);

  useEffect(() => {
    if (disabled) hide();
  }, [disabled, hide]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  // Escape hides an open tooltip immediately.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, hide]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    const bubble = tooltipRef.current;
    if (!trigger || !bubble) return;

    const triggerRect = trigger.getBoundingClientRect();
    const bubbleRect = bubble.getBoundingClientRect();
    const zoom = getRootZoomFactor();
    const viewportWidth =
      window.innerWidth || document.documentElement.clientWidth || 0;
    const maxLeft = viewportWidth - bubbleRect.width - VIEWPORT_MARGIN_PX;

    // Center below the trigger, then clamp within the viewport.
    let leftVisual = triggerRect.left + (triggerRect.width - bubbleRect.width) / 2;
    leftVisual = Math.max(
      VIEWPORT_MARGIN_PX,
      Math.min(leftVisual, Math.max(VIEWPORT_MARGIN_PX, maxLeft))
    );
    const topVisual = triggerRect.bottom + OFFSET_PX;

    // Coordinates from getBoundingClientRect are in visual viewport pixels,
    // while a CSS `zoom` on <html> scales fixed offsets again; normalize them.
    setPosition({ top: topVisual / zoom, left: leftVisual / zoom });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, content, shortcut, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => updatePosition();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open, updatePosition]);

  const child = React.Children.only(children) as React.ReactElement<TooltipTriggerProps>;
  const childProps = child.props;
  const childDescribedBy = childProps["aria-describedby"];
  const describedBy = open
    ? [childDescribedBy, tooltipId].filter(Boolean).join(" ")
    : childDescribedBy;

  const trigger = cloneElement(child, {
    ref: (node: HTMLElement | null) => {
      triggerRef.current = node;
    },
    "aria-describedby": describedBy || undefined,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onMouseEnter?.(e);
      scheduleShow();
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      childProps.onFocus?.(e);
      scheduleShow();
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      childProps.onBlur?.(e);
      hide();
    },
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onClick?.(e);
      hide();
    },
  });

  return (
    <>
      {trigger}
      {open &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={{
              position: "fixed",
              top: position?.top ?? 0,
              left: position?.left ?? 0,
              visibility: position ? "visible" : "hidden",
            }}
            className="pointer-events-none bg-qlf-inv border border-qlf-border-strong text-xs text-qlf-inv-fg rounded-[2px] shadow-qlf px-2.5 py-1.5 whitespace-nowrap z-[60] inline-flex items-center gap-2"
          >
            <span>{content}</span>
            {shortcut && (
              <kbd className="font-mono text-[0.7rem] text-qlf-tint bg-white/10 border border-white/25 px-1.5 py-0.5 rounded-[2px]">
                {shortcut}
              </kbd>
            )}
          </div>,
          document.body
        )}
    </>
  );
};

Tooltip.displayName = "Tooltip";

export default Tooltip;
