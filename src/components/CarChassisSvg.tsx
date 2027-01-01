import React from "react";
import { useI18n } from "../i18n";
import type { FourWheelValues, WheelId } from "../types/telemetry";

export type ChassisWheelStatus = "optimal" | "warning" | "danger" | "idle";

export interface ChassisWheelBadge {
  status: ChassisWheelStatus;
  coldBar: number;
  hotBar: number;
}

export interface CarChassisSvgProps {
  selectedWheel: WheelId;
  onSelectWheel: (wheel: WheelId) => void;
  wheels: FourWheelValues<ChassisWheelBadge>;
}

interface WheelPlacement {
  id: WheelId;
  x: number;
  y: number;
  w: number;
  h: number;
  side: "left" | "right";
}

const WHEEL_PLACEMENTS: WheelPlacement[] = [
  { id: "fl", x: 18, y: 74, w: 38, h: 70, side: "left" },
  { id: "fr", x: 204, y: 74, w: 38, h: 70, side: "right" },
  { id: "rl", x: 14, y: 272, w: 42, h: 76, side: "left" },
  { id: "rr", x: 204, y: 272, w: 42, h: 76, side: "right" },
];

function resolveStrokeColor(
  status: ChassisWheelStatus,
  isSelected: boolean
): string {
  if (isSelected) return "var(--qlf-accent)";
  switch (status) {
    case "danger":
      return "var(--qlf-alert)";
    case "optimal":
      return "var(--qlf-ink)";
    case "warning":
      return "var(--qlf-warn-line)";
    case "idle":
    default:
      return "var(--qlf-border-strong)";
  }
}

function resolveCarcassFill(
  status: ChassisWheelStatus,
  isSelected: boolean
): string {
  if (isSelected) return "var(--qlf-ink)";
  switch (status) {
    case "danger":
      return "var(--qlf-alert-bg)";
    case "optimal":
      return "var(--qlf-tint-soft)";
    case "warning":
      return "var(--qlf-warn-bg)";
    case "idle":
    default:
      return "var(--qlf-surface-alt)";
  }
}

function resolveStatusDot(
  status: ChassisWheelStatus,
  isSelected: boolean
): string {
  if (isSelected) return "var(--qlf-tint)";
  switch (status) {
    case "danger":
      return "var(--qlf-alert)";
    case "optimal":
      return "var(--qlf-ok)";
    case "warning":
      return "var(--qlf-warn-line)";
    case "idle":
    default:
      return "var(--qlf-accent)";
  }
}

function resolveLabelFill(
  status: ChassisWheelStatus,
  isSelected: boolean
): string {
  if (isSelected) return "var(--qlf-paper)";
  if (status === "danger") return "var(--qlf-alert-text)";
  return "var(--qlf-ink)";
}

function resolveValueFill(
  status: ChassisWheelStatus,
  isSelected: boolean
): string {
  if (isSelected) return "var(--qlf-tint)";
  switch (status) {
    case "danger":
      return "var(--qlf-alert-text)";
    case "warning":
      return "var(--qlf-warn)";
    case "optimal":
      return "var(--qlf-accent-text)";
    default:
      return "var(--qlf-ink-secondary)";
  }
}

export const CarChassisSvg: React.FC<CarChassisSvgProps> = React.memo(
  ({ selectedWheel, onSelectWheel, wheels }) => {
    const { dict } = useI18n();

    return (
      <div className="relative flex items-center justify-center select-none">
        <svg
          viewBox="0 0 260 420"
          className="w-full max-w-[192px] min-[1360px]:max-w-[224px] h-auto"
          role="img"
          aria-label={dict.chassis.ariaLabel}
        >
          {/* Engineering blueprint datum crosshairs & axis ticks */}
          <line
            x1="130"
            y1="22"
            x2="130"
            y2="398"
            stroke="var(--qlf-border-strong)"
            strokeWidth="0.75"
            strokeDasharray="4 4"
          />
          <line
            x1="6"
            y1="109"
            x2="254"
            y2="109"
            stroke="var(--qlf-border-strong)"
            strokeWidth="0.75"
            strokeDasharray="3 4"
          />
          <line
            x1="6"
            y1="310"
            x2="254"
            y2="310"
            stroke="var(--qlf-border-strong)"
            strokeWidth="0.75"
            strokeDasharray="3 4"
          />

          {/* Center registration ticks (quantized line motif) */}
          <g stroke="var(--qlf-border-strong)" strokeWidth="0.75">
            <line x1="126" y1="209" x2="134" y2="209" />
            <line x1="123" y1="109" x2="137" y2="109" />
            <line x1="123" y1="310" x2="137" y2="310" />
            <line x1="4" y1="104" x2="4" y2="114" />
            <line x1="256" y1="104" x2="256" y2="114" />
            <line x1="4" y1="305" x2="4" y2="315" />
            <line x1="256" y1="305" x2="256" y2="315" />
          </g>

          {/* Front Splitter & Dive Planes */}
          <path
            d="M 56 44 Q 130 16 204 44 L 210 56 Q 130 34 50 56 Z"
            fill="var(--qlf-surface-alt)"
            stroke="var(--qlf-ink)"
            strokeWidth="1.2"
          />
          <path
            d="M 74 44 L 88 26 L 172 26 L 186 44"
            fill="none"
            stroke="var(--qlf-border-strong)"
            strokeWidth="0.9"
          />
          {/* Front Canards */}
          <path
            d="M 48 58 L 64 52 M 212 58 L 196 52"
            stroke="var(--qlf-accent)"
            strokeWidth="1.8"
          />

          {/* Front Suspension Wishbones & Pushrods */}
          <path
            d="M 56 96 L 106 90 M 56 116 L 104 128 M 56 109 L 108 109"
            stroke="var(--qlf-ink-muted)"
            strokeWidth="1.35"
            fill="none"
          />
          <path
            d="M 204 96 L 154 90 M 204 116 L 156 128 M 204 109 L 152 109"
            stroke="var(--qlf-ink-muted)"
            strokeWidth="1.35"
            fill="none"
          />
          <rect
            x="54"
            y="96"
            width="5"
            height="26"
            fill="var(--qlf-surface-alt)"
            stroke="var(--qlf-ink)"
            strokeWidth="0.9"
          />
          <rect
            x="201"
            y="96"
            width="5"
            height="26"
            fill="var(--qlf-surface-alt)"
            stroke="var(--qlf-ink)"
            strokeWidth="0.9"
          />

          {/* Rear Suspension Wishbones */}
          <path
            d="M 56 294 L 106 289 M 56 322 L 106 334 M 56 310 L 106 310"
            stroke="var(--qlf-ink-muted)"
            strokeWidth="1.5"
            fill="none"
          />
          <path
            d="M 204 294 L 154 289 M 204 322 L 154 334 M 204 310 L 154 310"
            stroke="var(--qlf-ink-muted)"
            strokeWidth="1.5"
            fill="none"
          />
          <rect
            x="54"
            y="296"
            width="5"
            height="28"
            fill="var(--qlf-surface-alt)"
            stroke="var(--qlf-ink)"
            strokeWidth="0.9"
          />
          <rect
            x="201"
            y="296"
            width="5"
            height="28"
            fill="var(--qlf-surface-alt)"
            stroke="var(--qlf-ink)"
            strokeWidth="0.9"
          />

          {/* Main Chassis & Aerodynamic Sidepods */}
          <path
            d="M 106 42
               L 154 42
               L 164 88
               L 172 138
               L 184 156
               L 184 268
               L 164 296
               L 156 356
               L 104 356
               L 96 296
               L 76 268
               L 76 156
               L 88 138
               L 96 88
               Z"
            fill="var(--qlf-surface)"
            stroke="var(--qlf-ink)"
            strokeWidth="1.35"
          />

          {/* Sidepod Cooling Channels (technical blueprint hatch) */}
          <path
            d="M 85 168 L 85 258 M 175 168 L 175 258"
            stroke="var(--qlf-accent)"
            strokeOpacity="0.6"
            strokeWidth="1.2"
            strokeDasharray="6 4"
          />
          <path
            d="M 100 144 Q 90 160 88 184 M 160 144 Q 170 160 172 184"
            fill="none"
            stroke="var(--qlf-border-strong)"
            strokeWidth="1"
          />

          {/* Nosecone Aero Duct */}
          <path
            d="M 118 54 L 142 54 L 138 94 L 122 94 Z"
            fill="var(--qlf-surface-alt)"
            stroke="var(--qlf-border-strong)"
            strokeWidth="0.9"
          />

          {/* Cockpit Tub */}
          <ellipse
            cx="130"
            cy="192"
            rx="25"
            ry="44"
            fill="var(--qlf-surface-alt)"
            stroke="var(--qlf-ink)"
            strokeWidth="1.2"
          />

          {/* Driver Helmet Silhouette */}
          <circle
            cx="130"
            cy="194"
            r="10.5"
            fill="var(--qlf-paper)"
            stroke="var(--qlf-ink-muted)"
            strokeWidth="1.1"
          />

          {/* Cockpit Halo Structure */}
          <path
            d="M 130 148 L 130 176 M 130 176 Q 108 182 106 218 M 130 176 Q 152 182 154 218"
            fill="none"
            stroke="var(--qlf-ink)"
            strokeWidth="2.1"
            strokeLinecap="square"
          />

          {/* Roll Hoop & Engine Cover Spine */}
          <path
            d="M 122 232 L 138 232 L 135 338 L 125 338 Z"
            fill="var(--qlf-paper)"
            stroke="var(--qlf-border-strong)"
            strokeWidth="0.9"
          />

          {/* Rear Wing Endplates & Dual-Element Plane */}
          <rect
            x="58"
            y="366"
            width="144"
            height="24"
            fill="var(--qlf-surface-alt)"
            stroke="var(--qlf-ink)"
            strokeWidth="1.25"
          />
          <line
            x1="60"
            y1="378"
            x2="200"
            y2="378"
            stroke="var(--qlf-border-strong)"
            strokeWidth="1.2"
          />
          <rect
            x="54"
            y="362"
            width="6"
            height="32"
            fill="var(--qlf-ink)"
          />
          <rect
            x="200"
            y="362"
            width="6"
            height="32"
            fill="var(--qlf-ink)"
          />
          {/* Rear Diffuser Strakes */}
          <path
            d="M 106 356 L 106 366 M 122 356 L 122 366 M 138 356 L 138 366 M 154 356 L 154 366"
            stroke="var(--qlf-ink-muted)"
            strokeWidth="1.1"
          />

          {/* Interactive Wheels */}
          {WHEEL_PLACEMENTS.map((wp) => {
            const info = wheels[wp.id];
            const isSelected = selectedWheel === wp.id;
            const stroke = resolveStrokeColor(info.status, isSelected);
            const carcassFill = resolveCarcassFill(info.status, isSelected);
            const dotFill = resolveStatusDot(info.status, isSelected);
            const labelFill = resolveLabelFill(info.status, isSelected);
            const valueFill = resolveValueFill(info.status, isSelected);
            const cx = wp.x + wp.w / 2;
            const cy = wp.y + wp.h / 2;

            const wheelMeta = dict.common.wheels[wp.id];
            const hotText = Number.isFinite(info.hotBar)
              ? info.hotBar.toFixed(2)
              : "--";

            const bx = wp.x - 5;
            const by = wp.y - 5;
            const bw = wp.w + 10;
            const bh = wp.h + 10;
            const tick = 8;

            return (
              <g
                key={wp.id}
                onClick={() => onSelectWheel(wp.id)}
                className="cursor-pointer group chassis-wheel-btn"
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`${wheelMeta.code} - ${wheelMeta.full} (${hotText} ${dict.common.units.bar})`}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectWheel(wp.id);
                  }
                }}
              >
                <title>{`${wheelMeta.code} · ${wheelMeta.full}`}</title>

                {/* Grid-aligned corner registration reticle for selected wheel */}
                {isSelected && (
                  <g>
                    <rect
                      x={bx}
                      y={by}
                      width={bw}
                      height={bh}
                      fill="none"
                      stroke="var(--qlf-accent-bright)"
                      strokeOpacity="0.45"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <path
                      d={`M ${bx} ${by + tick} L ${bx} ${by} L ${bx + tick} ${by}
                          M ${bx + bw - tick} ${by} L ${bx + bw} ${by} L ${bx + bw} ${by + tick}
                          M ${bx} ${by + bh - tick} L ${bx} ${by + bh} L ${bx + tick} ${by + bh}
                          M ${bx + bw - tick} ${by + bh} L ${bx + bw} ${by + bh} L ${bx + bw} ${by + bh - tick}`}
                      fill="none"
                      stroke="var(--qlf-accent)"
                      strokeWidth="2.2"
                    />
                  </g>
                )}

                {/* Tire Carcass — sharp architectural block */}
                <rect
                  className="chassis-wheel-carcass"
                  x={wp.x}
                  y={wp.y}
                  width={wp.w}
                  height={wp.h}
                  rx="1"
                  fill={carcassFill}
                  stroke={stroke}
                  strokeWidth={isSelected ? 2 : 1.5}
                />

                {/* Quantized tread shoulder ticks */}
                <line
                  x1={wp.x + 5}
                  y1={wp.y + 6}
                  x2={wp.x + 5}
                  y2={wp.y + wp.h - 6}
                  stroke={isSelected ? "var(--qlf-tint)" : stroke}
                  strokeOpacity={isSelected ? 0.35 : 0.4}
                  strokeWidth="0.9"
                />
                <line
                  x1={wp.x + wp.w - 5}
                  y1={wp.y + 6}
                  x2={wp.x + wp.w - 5}
                  y2={wp.y + wp.h - 6}
                  stroke={isSelected ? "var(--qlf-tint)" : stroke}
                  strokeOpacity={isSelected ? 0.35 : 0.4}
                  strokeWidth="0.9"
                />

                {/* Wheel code */}
                <text
                  x={cx}
                  y={cy - 5}
                  textAnchor="middle"
                  fill={labelFill}
                  fontSize="12"
                  fontWeight="700"
                  fontFamily="monospace"
                >
                  {wheelMeta.code}
                </text>

                {/* Live hot bar badge */}
                <text
                  x={cx}
                  y={cy + 9}
                  textAnchor="middle"
                  fill={valueFill}
                  fontSize="11"
                  fontWeight="600"
                  fontFamily="monospace"
                >
                  {hotText}
                </text>

                {/* Status square marker */}
                <rect
                  x={cx - 6}
                  y={wp.y + wp.h - 11}
                  width="12"
                  height="3"
                  fill={dotFill}
                />
              </g>
            );
          })}

          {/* Front/Rear direction indicator */}
          <text
            x="130"
            y="14"
            textAnchor="middle"
            fill="var(--qlf-ink-muted)"
            fontSize="10"
            fontWeight="600"
            fontFamily="monospace"
            letterSpacing="2"
          >
            {dict.chassis.frontLabel}
          </text>
          <text
            x="130"
            y="412"
            textAnchor="middle"
            fill="var(--qlf-ink-muted)"
            fontSize="10"
            fontFamily="monospace"
            letterSpacing="2"
          >
            {dict.chassis.rearLabel}
          </text>
        </svg>
      </div>
    );
  }
);

CarChassisSvg.displayName = "CarChassisSvg";

export default CarChassisSvg;
