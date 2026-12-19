import { useEffect, useState, type Ref } from "react";
import { parseTirePressureBar } from "../utils/pressureInput";

export interface TirePressureInputProps {
  ref?: Ref<HTMLInputElement>;
  id?: string;
  value: number | null;
  min?: number;
  max?: number;
  step?: number | string;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  className: string;
  /** When true, clearing the field commits NaN instead of reverting on blur. */
  allowEmpty?: boolean;
  onCommit: (next: number) => void;
}

function formatBarValue(val: number | null): string {
  return typeof val === "number" && Number.isFinite(val) ? val.toFixed(2) : "";
}

export function TirePressureInput({
  ref,
  id,
  value,
  min,
  max,
  step = "0.01",
  disabled,
  placeholder,
  ariaLabel,
  className,
  allowEmpty = false,
  onCommit,
}: TirePressureInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatBarValue(value));

  useEffect(() => {
    if (!focused) {
      setDraft(formatBarValue(value));
    }
  }, [value, focused]);

  return (
    <input
      ref={ref}
      id={id}
      type="number"
      step={step}
      min={min}
      max={max}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      value={focused ? draft : formatBarValue(value)}
      onFocus={() => {
        setDraft(formatBarValue(value));
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        const parsed = parseTirePressureBar(draft);
        if (Number.isFinite(parsed)) {
          onCommit(parsed);
          setDraft(parsed.toFixed(2));
        } else if (allowEmpty && draft.trim() === "") {
          onCommit(Number.NaN);
          setDraft("");
        } else {
          setDraft(formatBarValue(value));
        }
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() === "") {
          if (allowEmpty) onCommit(Number.NaN);
          return;
        }
        const parsed = parseTirePressureBar(raw);
        if (Number.isFinite(parsed)) {
          onCommit(parsed);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      className={className}
    />
  );
}
