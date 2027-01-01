import React, { useEffect, useId, useMemo, useRef, useState } from "react";

export type QuantizedLineFieldVariant = "canvas" | "hero" | "nav" | "badge";

export interface QuantizedLineFieldProps {
  variant?: QuantizedLineFieldVariant;
  interactive?: boolean;
  scanOverlay?: boolean;
  className?: string;
}

/** 4 discrete quantized stroke weights characteristic of Quantized Line Field. */
const QUANTIZED_WIDTHS = [0.5, 1, 2, 3.5] as const;

interface LineConfig {
  cols: number;
  width: number;
  height: number;
  opacity: number;
  baseAlpha: number;
  drift: boolean;
}

const VARIANT_CONFIG: Record<QuantizedLineFieldVariant, LineConfig> = {
  canvas: {
    cols: 64,
    width: 1280,
    height: 720,
    opacity: 0.06,
    baseAlpha: 0.85,
    drift: false,
  },
  hero: {
    cols: 46,
    width: 920,
    height: 240,
    opacity: 0.16,
    baseAlpha: 0.9,
    drift: true,
  },
  nav: {
    cols: 20,
    width: 200,
    height: 60,
    opacity: 0.16,
    baseAlpha: 0.95,
    drift: false,
  },
  badge: {
    cols: 9,
    width: 72,
    height: 24,
    opacity: 0.22,
    baseAlpha: 1,
    drift: false,
  },
};

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", sync);
      return () => mq.removeEventListener("change", sync);
    }
    return undefined;
  }, []);

  return reduced;
}

function quantizeWave(index: number, total: number, seed: number): number {
  const u = index / Math.max(1, total - 1);
  const wave =
    0.5 +
    0.28 * Math.sin(u * Math.PI * 3.1 + seed) +
    0.16 * Math.cos(u * Math.PI * 7.3 - seed * 0.7) +
    0.06 * Math.sin(u * Math.PI * 13.0 + seed * 1.4);
  const clamped = Math.min(0.999, Math.max(0, wave));
  return Math.floor(clamped * QUANTIZED_WIDTHS.length);
}

/**
 * Lightweight, pointer-events-none SVG field of 4-tier quantized vertical lines
 * with optional slow phase drift, subtle pointer spring displacement (hero only),
 * and a low-opacity grid-aligned scan overlay.
 */
export const QuantizedLineField: React.FC<QuantizedLineFieldProps> = React.memo(
  ({
    variant = "canvas",
    interactive = false,
    scanOverlay = variant === "canvas" || variant === "hero",
    className = "",
  }) => {
    const cfg = VARIANT_CONFIG[variant];
    const reducedMotion = usePrefersReducedMotion();
    const scanId = useId();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const lineRefs = useRef<Array<SVGLineElement | null>>([]);
    const rafRef = useRef<number | null>(null);
    const targetRef = useRef<{ x: number; active: boolean }>({
      x: 0.5,
      active: false,
    });
    const currentOffsetsRef = useRef<number[]>([]);

    const lines = useMemo(() => {
      const seed =
        variant === "hero" ? 0.8 : variant === "nav" ? 2.1 : variant === "badge" ? 1.4 : 0.3;
      const step = cfg.width / Math.max(1, cfg.cols);
      return Array.from({ length: cfg.cols }, (_, i) => {
        const tier = quantizeWave(i, cfg.cols, seed);
        const x = Number(((i + 0.5) * step).toFixed(2));
        const strokeWidth = QUANTIZED_WIDTHS[tier];
        const accent =
          variant === "hero" && tier === 3 && i % 5 === 0
            ? "var(--qlf-accent)"
            : variant === "nav" && tier >= 2
              ? "var(--qlf-accent)"
              : variant === "badge" && tier >= 2
                ? "var(--qlf-accent)"
                : "var(--qlf-line-color)";
        const alpha = Number(
          (cfg.baseAlpha * (0.45 + tier * 0.18)).toFixed(2)
        );
        return { x, strokeWidth, accent, alpha, tier };
      });
    }, [cfg, variant]);

    // Gentle spring-damped horizontal displacement near pointer (opt-in only)
    useEffect(() => {
      if (!interactive || reducedMotion || variant !== "hero") return;
      const node = containerRef.current;
      const parent = node?.parentElement;
      if (!parent) return;

      currentOffsetsRef.current = new Array(lines.length).fill(0);

      const stepAnimation = () => {
        const { x: pointerU, active } = targetRef.current;
        let maxDelta = 0;
        const offsets = currentOffsetsRef.current;

        for (let i = 0; i < lines.length; i++) {
          const lineU = i / Math.max(1, lines.length - 1);
          const dist = lineU - pointerU;
          const absDist = Math.abs(dist);
          const desired =
            active && absDist < 0.22
              ? Math.sign(dist || 1) * (1 - absDist / 0.22) * (1 - absDist / 0.22) * 7.5
              : 0;
          const next = offsets[i] + (desired - offsets[i]) * 0.18;
          offsets[i] = Math.abs(next) < 0.05 ? 0 : next;
          maxDelta = Math.max(maxDelta, Math.abs(desired - offsets[i]));

          const el = lineRefs.current[i];
          if (el) {
            el.setAttribute(
              "transform",
              offsets[i] === 0 ? "" : `translate(${offsets[i].toFixed(2)} 0)`
            );
          }
        }

        if (maxDelta > 0.06 || active) {
          rafRef.current = window.requestAnimationFrame(stepAnimation);
        } else {
          rafRef.current = null;
        }
      };

      const startLoop = () => {
        if (rafRef.current === null) {
          rafRef.current = window.requestAnimationFrame(stepAnimation);
        }
      };

      const handleMove = (e: PointerEvent) => {
        const rect = parent.getBoundingClientRect();
        if (rect.width <= 0) return;
        targetRef.current = {
          x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
          active: true,
        };
        startLoop();
      };

      const handleLeave = () => {
        targetRef.current = { x: 0.5, active: false };
        startLoop();
      };

      parent.addEventListener("pointermove", handleMove, { passive: true });
      parent.addEventListener("pointerleave", handleLeave, { passive: true });
      return () => {
        parent.removeEventListener("pointermove", handleMove);
        parent.removeEventListener("pointerleave", handleLeave);
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };
    }, [interactive, reducedMotion, variant, lines.length]);

    return (
      <div
        ref={containerRef}
        aria-hidden="true"
        data-qlf-field={variant}
        className={`pointer-events-none select-none overflow-hidden ${className}`}
      >
        <svg
          viewBox={`0 0 ${cfg.width} ${cfg.height}`}
          preserveAspectRatio="none"
          className={`w-full h-full block ${cfg.drift && !reducedMotion ? "qlf-drift-slow scale-x-105" : ""}`}
          style={{ opacity: cfg.opacity }}
        >
          {scanOverlay && (
            <defs>
              <pattern
                id={scanId}
                width="12"
                height="12"
                patternUnits="userSpaceOnUse"
              >
                <line
                  x1="0"
                  y1="11.5"
                  x2="12"
                  y2="11.5"
                  stroke="var(--qlf-line-color)"
                  strokeWidth="0.6"
                  strokeOpacity="0.28"
                />
              </pattern>
            </defs>
          )}
          <g>
            {lines.map((line, idx) => (
              <line
                key={idx}
                ref={(el) => {
                  lineRefs.current[idx] = el;
                }}
                x1={line.x}
                y1={0}
                x2={line.x}
                y2={cfg.height}
                stroke={line.accent}
                strokeWidth={line.strokeWidth}
                strokeOpacity={line.alpha}
              />
            ))}
          </g>
          {scanOverlay && (
            <rect
              x="0"
              y="0"
              width={cfg.width}
              height={cfg.height}
              fill={`url(#${scanId})`}
            />
          )}
        </svg>
      </div>
    );
  }
);

QuantizedLineField.displayName = "QuantizedLineField";

export default QuantizedLineField;
