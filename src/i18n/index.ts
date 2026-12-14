import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { LocaleCode, TyrePreset } from "../types/telemetry";
import { deDE } from "./locales/de-DE";
import { enUS } from "./locales/en-US";
import { jaJP } from "./locales/ja-JP";
import { zhCN } from "./locales/zh-CN";
import type {
  BuiltinPresetId,
  LocaleMeta,
  PresetCategoryKey,
  TranslationSchema,
} from "./types";

export const DEFAULT_LOCALE: LocaleCode = "zh-CN";

const STORAGE_KEY = "pitwall.locale";

export const LOCALE_OPTIONS: LocaleMeta[] = [
  {
    code: "zh-CN",
    nativeLabel: "简体中文",
    shortLabel: "中文",
    englishLabel: "Chinese (Simplified)",
  },
  {
    code: "en-US",
    nativeLabel: "English",
    shortLabel: "EN",
    englishLabel: "English",
  },
  {
    code: "ja-JP",
    nativeLabel: "日本語",
    shortLabel: "日本語",
    englishLabel: "Japanese",
  },
  {
    code: "de-DE",
    nativeLabel: "Deutsch",
    shortLabel: "DE",
    englishLabel: "German",
  },
];

export const TRANSLATIONS: Record<LocaleCode, TranslationSchema> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "de-DE": deDE,
};

export function normalizeLocale(raw?: string | null): LocaleCode {
  if (!raw) return DEFAULT_LOCALE;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.startsWith("en")) return "en-US";
  if (trimmed.startsWith("ja")) return "ja-JP";
  if (trimmed.startsWith("de")) return "de-DE";
  if (trimmed.startsWith("zh")) return "zh-CN";
  return DEFAULT_LOCALE;
}

export function detectInitialLocale(): LocaleCode {
  if (typeof window !== "undefined") {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored && stored.trim() !== "") {
        return normalizeLocale(stored);
      }
    } catch {
      // Ignore storage access errors in restricted webviews
    }
  }
  if (typeof navigator !== "undefined" && navigator.language) {
    return normalizeLocale(navigator.language);
  }
  return DEFAULT_LOCALE;
}

export function formatMessage(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      return String(params[key]);
    }
    return match;
  });
}

function isBuiltinPresetId(
  id: string,
  items: Record<BuiltinPresetId, { name: string; notes: string }>
): id is BuiltinPresetId {
  return Object.prototype.hasOwnProperty.call(items, id);
}

export function getLocalizedPresetName(
  preset: TyrePreset,
  locale: LocaleCode
): string {
  const items = TRANSLATIONS[locale].presets.items;
  if (preset.isBuiltin && isBuiltinPresetId(preset.id, items)) {
    return items[preset.id].name;
  }
  return preset.name;
}

export function getLocalizedPresetNotes(
  preset: TyrePreset,
  locale: LocaleCode
): string {
  const items = TRANSLATIONS[locale].presets.items;
  if (preset.isBuiltin && isBuiltinPresetId(preset.id, items)) {
    return items[preset.id].notes;
  }
  return preset.notes;
}

export function getLocalizedCategoryLabel(
  category: string,
  locale: LocaleCode
): string {
  const categories = TRANSLATIONS[locale].presets.categories;
  if (Object.prototype.hasOwnProperty.call(categories, category)) {
    return categories[category as PresetCategoryKey];
  }
  return category;
}

export interface I18nContextValue {
  locale: LocaleCode;
  setLocale: (next: LocaleCode) => void;
  dict: TranslationSchema;
  locales: LocaleMeta[];
  fmt: (
    template: string,
    params?: Record<string, string | number>
  ) => string;
  presetName: (preset: TyrePreset) => string;
  presetNotes: (preset: TyrePreset) => string;
  categoryLabel: (category: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
  dict: TRANSLATIONS[DEFAULT_LOCALE],
  locales: LOCALE_OPTIONS,
  fmt: formatMessage,
  presetName: (preset) => getLocalizedPresetName(preset, DEFAULT_LOCALE),
  presetNotes: (preset) => getLocalizedPresetNotes(preset, DEFAULT_LOCALE),
  categoryLabel: (category) =>
    getLocalizedCategoryLabel(category, DEFAULT_LOCALE),
});

export interface I18nProviderProps {
  locale?: LocaleCode;
  onLocaleChange?: (locale: LocaleCode) => void;
  children: React.ReactNode;
}

export function I18nProvider({
  locale: controlledLocale,
  onLocaleChange,
  children,
}: I18nProviderProps) {
  const [internalLocale, setInternalLocale] = useState<LocaleCode>(() =>
    detectInitialLocale()
  );

  const locale =
    controlledLocale !== undefined
      ? normalizeLocale(controlledLocale)
      : internalLocale;

  const setLocale = useCallback(
    (next: LocaleCode) => {
      const normalized = normalizeLocale(next);
      if (controlledLocale === undefined) {
        setInternalLocale(normalized);
      }
      onLocaleChange?.(normalized);
    },
    [controlledLocale, onLocaleChange]
  );

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_KEY, locale);
      } catch {
        // Ignore storage write errors
      }
    }
  }, [locale]);

  const value = useMemo<I18nContextValue>(() => {
    const dict = TRANSLATIONS[locale];
    return {
      locale,
      setLocale,
      dict,
      locales: LOCALE_OPTIONS,
      fmt: formatMessage,
      presetName: (preset: TyrePreset) =>
        getLocalizedPresetName(preset, locale),
      presetNotes: (preset: TyrePreset) =>
        getLocalizedPresetNotes(preset, locale),
      categoryLabel: (category: string) =>
        getLocalizedCategoryLabel(category, locale),
    };
  }, [locale, setLocale]);

  return React.createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export type {
  BuiltinPresetId,
  LocaleMeta,
  PresetCategoryKey,
  TranslationSchema,
  WheelLabels,
} from "./types";
