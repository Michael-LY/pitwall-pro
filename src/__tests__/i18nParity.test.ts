import { describe, expect, it } from "vitest";
import builtinPresetsJson from "../../src-tauri/assets/tyre_presets.json";
import {
  DEFAULT_LOCALE,
  formatMessage,
  getLocalizedCategoryLabel,
  getLocalizedPresetName,
  getLocalizedPresetNotes,
  normalizeLocale,
  TRANSLATIONS,
} from "../i18n";
import type { LocaleCode, TyrePreset } from "../types/telemetry";

const LOCALES: LocaleCode[] = ["zh-CN", "en-US", "ja-JP", "de-DE"];

function flattenStrings(
  obj: unknown,
  prefix = ""
): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  if (typeof obj === "string") {
    entries.push([prefix, obj]);
    return entries;
  }
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    for (const [key, val] of Object.entries(obj)) {
      const next = prefix ? `${prefix}.${key}` : key;
      entries.push(...flattenStrings(val, next));
    }
  }
  return entries;
}

function extractPlaceholders(str: string): string[] {
  const found = new Set<string>();
  const re = /\{([a-zA-Z0-9_]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(str)) !== null) {
    found.add(m[1]);
  }
  return Array.from(found).sort();
}

describe("i18n parity, placeholders, and strict bar/°C metrology", () => {
  const baseEntries = flattenStrings(TRANSLATIONS["zh-CN"]);
  const baseMap = new Map(baseEntries);

  it("has identical leaf keys across all 4 locales with no empty strings", () => {
    const baseKeys = Array.from(baseMap.keys()).sort();

    for (const locale of LOCALES) {
      const entries = flattenStrings(TRANSLATIONS[locale]);
      const keys = entries.map(([k]) => k).sort();

      expect(keys, `key mismatch for locale ${locale}`).toEqual(baseKeys);

      for (const [k, val] of entries) {
        expect(
          val.trim().length,
          `empty string at ${locale}:${k}`
        ).toBeGreaterThan(0);
      }
    }
  });

  it("preserves identical {placeholder} tokens across all 4 locales", () => {
    for (const [key, baseVal] of baseEntries) {
      const baseTokens = extractPlaceholders(baseVal);
      for (const locale of LOCALES) {
        const val = new Map(flattenStrings(TRANSLATIONS[locale])).get(key) ?? "";
        const tokens = extractPlaceholders(val);
        expect(
          tokens,
          `placeholder mismatch at ${locale}:${key} (base="${baseVal}", val="${val}")`
        ).toEqual(baseTokens);
      }
    }
  });

  it("strictly enforces bar and °C metrology (no psi, °F, ℉, kPa, or fahrenheit)", () => {
    const forbidden = [
      /\bpsi\b/i,
      /\bkpa\b/i,
      /°\s*F\b/,
      /℉/,
      /fahrenheit/i,
    ];

    for (const locale of LOCALES) {
      for (const [key, val] of flattenStrings(TRANSLATIONS[locale])) {
        for (const pattern of forbidden) {
          expect(
            pattern.test(val),
            `forbidden unit matching ${pattern} at ${locale}:${key}: "${val}"`
          ).toBe(false);
        }
      }
    }
  });

  it("covers all built-in presets and categories from src-tauri/assets/tyre_presets.json", () => {
    const builtinPresets = builtinPresetsJson as TyrePreset[];
    expect(builtinPresets.length).toBeGreaterThanOrEqual(10);

    for (const locale of LOCALES) {
      for (const preset of builtinPresets) {
        expect(preset.isBuiltin).toBe(true);
        const locName = getLocalizedPresetName(preset, locale);
        const locNotes = getLocalizedPresetNotes(preset, locale);
        const locCat = getLocalizedCategoryLabel(preset.category, locale);
        expect(locName.trim().length, `missing name ${locale}:${preset.id}`).toBeGreaterThan(0);
        expect(locNotes.trim().length, `missing notes ${locale}:${preset.id}`).toBeGreaterThan(0);
        expect(locCat.trim().length, `missing category ${locale}:${preset.category}`).toBeGreaterThan(0);
      }
    }
  });

  it("does not duplicate formula labels in O-M-I subtitle strings", () => {
    for (const locale of LOCALES) {
      const { subtitleRightDir, subtitleCamber } = TRANSLATIONS[locale].omi;
      expect(subtitleRightDir).not.toMatch(/ΔTm\s*=/);
      expect(subtitleCamber).not.toMatch(/ΔTio\s*=/);
    }
  });

  it("localizes reportModal.iframeTitle for non-English locales", () => {
    expect(TRANSLATIONS["zh-CN"].reportModal.iframeTitle).not.toBe(
      TRANSLATIONS["en-US"].reportModal.iframeTitle
    );
    expect(TRANSLATIONS["ja-JP"].reportModal.iframeTitle).not.toBe(
      TRANSLATIONS["en-US"].reportModal.iframeTitle
    );
    expect(TRANSLATIONS["de-DE"].reportModal.iframeTitle).not.toBe(
      TRANSLATIONS["en-US"].reportModal.iframeTitle
    );
  });

  it("normalizes locales, formats placeholders safely, and falls back for custom presets", () => {
    expect(normalizeLocale("en_GB")).toBe("en-US");
    expect(normalizeLocale("JA-jp")).toBe("ja-JP");
    expect(normalizeLocale("de-AT")).toBe("de-DE");
    expect(normalizeLocale("zh-Hans")).toBe("zh-CN");
    expect(normalizeLocale("fr-FR")).toBe(DEFAULT_LOCALE);
    expect(normalizeLocale(null)).toBe(DEFAULT_LOCALE);

    expect(
      formatMessage("Saved {name} ({count})", { name: "$& special", count: 3 })
    ).toBe("Saved $& special (3)");
    expect(formatMessage("Keep {unknown} token", { known: 1 })).toBe(
      "Keep {unknown} token"
    );

    const customPreset: TyrePreset = {
      id: "custom_1",
      name: "My Custom Slick",
      category: "CustomCat",
      hotTargetBar: 2.0,
      hotMinBar: 1.95,
      hotMaxBar: 2.05,
      coldRefBar: 1.6,
      tempMinC: 75,
      tempMaxC: 95,
      kFactor: 0.007,
      isBuiltin: false,
      notes: "Custom notes",
    };
    expect(getLocalizedPresetName(customPreset, "de-DE")).toBe("My Custom Slick");
    expect(getLocalizedPresetNotes(customPreset, "ja-JP")).toBe("Custom notes");
    expect(getLocalizedCategoryLabel("CustomCat", "en-US")).toBe("CustomCat");
  });
});
