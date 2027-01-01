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
  { id: "fl", x: 18, y: 74, w: 36, h: 68, side: "left" },
  { id: "fr", x: 206, y: 74, w: 36, h: 68, side: "right" },
  { id: "rl", x: 14, y: 274, w: 40, h: 74, side: "left" },
  { id: "rr", x: 206, y: 274, w: 40, h: 74, side: "right" },
];

function resolveStrokeColor(
  status: ChassisWheelStatus,
  isSelected: boolean
): string {
  if (isSelected) return "#F59E0B";
  switch (status) {
    case "danger":
      return "#EF4444";
    case "optimal":
      return "#10B981";
    case "warning":
      return "#F59E0B";
    case "idle":
    default:
      return "#06B6D4";
  }
}

function resolveFillGlow(
  status: ChassisWheelStatus,
  isSelected: boolean
): string {
  if (isSelected) return "rgba(245, 158, 11, 0.20)";
  switch (status) {
    case "danger":
      return "rgba(239, 68, 68, 0.16)";
    case "optimal":
      return "rgba(16, 185, 129, 0.14)";
    case "warning":
      return "rgba(245, 158, 11, 0.12)";
    case "idle":
    default:
      return "rgba(6, 182, 212, 0.10)";
  }
}

export const CarChassisSvg: React.FC<CarChassisSvgProps> = React.memo(({
  selectedWheel,
  onSelectWheel,
  wheels,
}) => {
  const { dict } = useI18n();

  return (
    <div className="relative flex items-center justify-center select-none">
      <svg
        viewBox="0 0 260 420"
        className="w-full max-w-[192px] min-[1360px]:max-w-[224px] h-auto drop-shadow-[0_0_24px_rgba(6,182,212,0.08)]"
        role="img"
        aria-label={dict.chassis.ariaLabel}
      >
        <defs>
          <filter id="amberGlow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="statusGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient id="chassisBody" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#16202C" stopOpacity="0.92" />
            <stop offset="50%" stopColor="#0E141D" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#121A24" stopOpacity="0.92" />
          </linearGradient>
        </defs>

        {/* Subtle telemetry datum crosshairs */}
        <line
          x1="130"
          y1="14"
          x2="130"
          y2="408"
          stroke="#1F2937"
          strokeWidth="1"
          strokeDasharray="4 4"
        />
        <line
          x1="12"
          y1="108"
          x2="248"
          y2="108"
          stroke="#1F2937"
          strokeWidth="1"
          strokeDasharray="3 4"
        />
        <line
          x1="12"
          y1="311"
          x2="248"
          y2="311"
          stroke="#1F2937"
          strokeWidth="1"
          strokeDasharray="3 4"
        />

        {/* Front Splitter & Dive Planes */}
        <path
          d="M 56 44 Q 130 16 204 44 L 210 56 Q 130 34 50 56 Z"
          fill="#111822"
          stroke="#2C3A4B"
          strokeWidth="1.2"
        />
        <path
          d="M 74 44 L 88 26 L 172 26 L 186 44"
          fill="none"
          stroke="#374151"
          strokeWidth="1"
        />
        {/* Front Canards */}
        <path
          d="M 48 58 L 64 52 M 212 58 L 196 52"
          stroke="#06B6D4"
          strokeOpacity="0.45"
          strokeWidth="1.5"
        />

        {/* Front Suspension Wishbones & Pushrods */}
        {/* FL Wishbones */}
        <path
          d="M 54 96 L 106 90 M 54 114 L 104 128 M 54 108 L 108 108"
          stroke="#4B5563"
          strokeWidth="1.6"
          fill="none"
        />
        {/* FR Wishbones */}
        <path
          d="M 206 96 L 154 90 M 206 114 L 156 128 M 206 108 L 152 108"
          stroke="#4B5563"
          strokeWidth="1.6"
          fill="none"
        />
        {/* Wheel Hubs Front */}
        <rect x="52" y="96" width="6" height="24" rx="2" fill="#374151" />
        <rect x="202" y="96" width="6" height="24" rx="2" fill="#374151" />

        {/* Rear Suspension Wishbones */}
        {/* RL Wishbones */}
        <path
          d="M 54 296 L 106 290 M 54 322 L 106 334 M 54 311 L 106 311"
          stroke="#4B5563"
          strokeWidth="1.8"
          fill="none"
        />
        {/* RR Wishbones */}
        <path
          d="M 206 296 L 154 290 M 206 322 L 154 334 M 206 311 L 154 311"
          stroke="#4B5563"
          strokeWidth="1.8"
          fill="none"
        />
        {/* Wheel Hubs Rear */}
        <rect x="52" y="298" width="6" height="26" rx="2" fill="#374151" />
        <rect x="202" y="298" width="6" height="26" rx="2" fill="#374151" />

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
          fill="url(#chassisBody)"
          stroke="#334155"
          strokeWidth="1.5"
        />

        {/* Sidepod Cooling Louvers / Flow Channels */}
        <path
          d="M 85 168 L 85 258 M 175 168 L 175 258"
          stroke="#06B6D4"
          strokeOpacity="0.3"
          strokeWidth="1.2"
          strokeDasharray="6 4"
        />
        <path
          d="M 100 144 Q 90 160 88 184 M 160 144 Q 170 160 172 184"
          fill="none"
          stroke="#2C3A4B"
          strokeWidth="1.2"
        />

        {/* Nosecone Aero Duct */}
        <path
          d="M 118 54 L 142 54 L 138 94 L 122 94 Z"
          fill="#090C10"
          stroke="#1F2937"
          strokeWidth="1"
        />

        {/* Cockpit Tub */}
        <ellipse
          cx="130"
          cy="192"
          rx="25"
          ry="44"
          fill="#07090C"
          stroke="#2C3A4B"
          strokeWidth="1.3"
        />

        {/* Driver Helmet Silhouette */}
        <circle
          cx="130"
          cy="194"
          r="11"
          fill="#111827"
          stroke="#475569"
          strokeWidth="1.2"
        />

        {/* Cockpit Halo Structure */}
        <path
          d="M 130 148 L 130 176 M 130 176 Q 108 182 106 218 M 130 176 Q 152 182 154 218"
          fill="none"
          stroke="#64748B"
          strokeWidth="2.4"
          strokeLinecap="round"
        />

        {/* Roll Hoop & Engine Cover Spine */}
        <path
          d="M 122 232 L 138 232 L 135 338 L 125 338 Z"
          fill="#0B1017"
          stroke="#334155"
          strokeWidth="1"
        />

        {/* Rear Wing Endplates & Dual-Element Plane */}
        <rect
          x="58"
          y="366"
          width="144"
          height="24"
          rx="3"
          fill="#0E141D"
          stroke="#334155"
          strokeWidth="1.4"
        />
        <line
          x1="60"
          y1="378"
          x2="200"
          y2="378"
          stroke="#1F2937"
          strokeWidth="1.5"
        />
        <rect x="54" y="362" width="6" height="32" rx="1.5" fill="#1E293B" stroke="#475569" strokeWidth="1" />
        <rect x="200" y="362" width="6" height="32" rx="1.5" fill="#1E293B" stroke="#475569" strokeWidth="1" />
        {/* Rear Diffuser Strakes */}
        <path
          d="M 106 356 L 106 366 M 122 356 L 122 366 M 138 356 L 138 366 M 154 356 L 154 366"
          stroke="#374151"
          strokeWidth="1.2"
        />

        {/* Interactive Wheels */}
        {WHEEL_PLACEMENTS.map((wp) => {
          const info = wheels[wp.id];
          const isSelected = selectedWheel === wp.id;
          const stroke = resolveStrokeColor(info.status, isSelected);
          const fillGlow = resolveFillGlow(info.status, isSelected);
          const cx = wp.x + wp.w / 2;
          const cy = wp.y + wp.h / 2;

          const wheelMeta = dict.common.wheels[wp.id];
          const hotText = Number.isFinite(info.hotBar)
            ? info.hotBar.toFixed(2)
            : "--";

          return (
            <g
              key={wp.id}
              onClick={() => onSelectWheel(wp.id)}
              className="cursor-pointer group chassis-wheel-btn"
              filter={isSelected ? "url(#amberGlow)" : "url(#statusGlow)"}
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
              {/* Outer selection halo */}
              {isSelected && (
                <rect
                  x={wp.x - 4}
                  y={wp.y - 4}
                  width={wp.w + 8}
                  height={wp.h + 8}
                  rx="9"
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth="1.4"
                  strokeDasharray="4 2"
                />
              )}

              {/* Tire Carcass */}
              <rect
                className="chassis-wheel-carcass"
                x={wp.x}
                y={wp.y}
                width={wp.w}
                height={wp.h}
                rx="6"
                fill="#0D1219"
                stroke={stroke}
                strokeWidth={isSelected ? 2.4 : 1.8}
              />

              {/* Subtle inner glow fill */}
              <rect
                x={wp.x + 2}
                y={wp.y + 2}
                width={wp.w - 4}
                height={wp.h - 4}
                rx="4"
                fill={fillGlow}
              />

              {/* Tread shoulder lines */}
              <line
                x1={wp.x + 7}
                y1={wp.y + 6}
                x2={wp.x + 7}
                y2={wp.y + wp.h - 6}
                stroke={stroke}
                strokeOpacity="0.25"
                strokeWidth="1"
              />
              <line
                x1={wp.x + wp.w - 7}
                y1={wp.y + 6}
                x2={wp.x + wp.w - 7}
                y2={wp.y + wp.h - 6}
                stroke={stroke}
                strokeOpacity="0.25"
                strokeWidth="1"
              />

              {/* Wheel label */}
              <text
                x={cx}
                y={cy - 4}
                textAnchor="middle"
                fill={isSelected ? "#FBBF24" : "#E5E7EB"}
                fontSize="13"
                fontWeight="700"
                fontFamily="monospace"
              >
                {wheelMeta.code}
              </text>

              {/* Live cold/hot mini bar badge inside wheel */}
              <text
                x={cx}
                y={cy + 10}
                textAnchor="middle"
                fill={stroke}
                fontSize="11"
                fontWeight="600"
                fontFamily="monospace"
              >
                {hotText}
              </text>

              {/* Status LED */}
              <circle
                cx={cx}
                cy={wp.y + wp.h - 10}
                r="2.5"
                fill={stroke}
              />
            </g>
          );
        })}

        {/* Front/Rear direction indicator */}
        <text
          x="130"
          y="16"
          textAnchor="middle"
          fill="#6B7280"
          fontSize="11"
          fontFamily="monospace"
          letterSpacing="2"
        >
          {dict.chassis.frontLabel}
        </text>
        <text
          x="130"
          y="412"
          textAnchor="middle"
          fill="#4B5563"
          fontSize="11"
          fontFamily="monospace"
          letterSpacing="2"
        >
          {dict.chassis.rearLabel}
        </text>
      </svg>
    </div>
  );
});

CarChassisSvg.displayName = "CarChassisSvg";

export default CarChassisSvg;
