// Persistent Studio customization: light/dark mode, color themes, custom accent, syntax
// palettes, interface and code fonts, editor typography, preview position, and Live Preview
// behaviour. Also owns the Customize drawer and the Ctrl+` theme quick pick.

import { downloadText, glideSelection, h, icon, quickPick, removeWithExit, toast, withViewTransition } from "./dom.js";

const PREFS_STORAGE_KEY = "optmentor_prefs_v3";
const PREV_PREFS_STORAGE_KEY = "optmentor_prefs_v2";
const LEGACY_THEME_KEY = "optmentor_theme";
const LEGACY_STUDIO_PREFS_KEY = "optmentor_studio_prefs_v1";
const SYSTEM_LIGHT_QUERY = window.matchMedia("(prefers-color-scheme: light)");
const FONT_SIZE_MIN = 8;
const FONT_SIZE_MAX = 100;
const CODE_WEIGHT_MIN = 100;
const CODE_WEIGHT_MAX = 900;
const CODE_WEIGHT_STEP = 100;
const CUSTOM_FONT_DB = "optmentor_fonts_v1";
const CUSTOM_FONT_STORE = "fonts";
const CUSTOM_CODE_FAMILY = "OPTMentorCustomCode";
const CUSTOM_UI_FAMILY = "OPTMentorCustomUI";
// Outside this range the top bar wraps or its buttons get too small to tap.
const UI_SCALE_MIN = 0.8;
const UI_SCALE_MAX = 1.25;
const UI_SCALE_STEP = 0.05;
// Fonts other than JetBrains Mono and Google Sans (linked in index.html) load on first use.
const GOOGLE_FONTS_CSS = "https://fonts.googleapis.com/css2?display=swap&family=";
// Accents brighter than this need dark text on filled buttons to keep 4.5:1 contrast.
const BRIGHT_ACCENT_LUMINANCE = 0.36;

export const COLOR_THEMES = [
  { id: "sage", group: "Classic", label: "Sage", lightBg: "#e3e2da", darkBg: "#161c1a", lightAccent: "#3f675a", darkAccent: "#9fc7b8" },
  { id: "slate", group: "Classic", label: "Slate", lightBg: "#e5e8ec", darkBg: "#14191f", lightAccent: "#2c587c", darkAccent: "#85bae3" },
  { id: "terracotta", group: "Classic", label: "Terracotta", lightBg: "#ebe4dc", darkBg: "#1d1715", lightAccent: "#9d452c", darkAccent: "#e89c82" },
  { id: "amber", group: "Classic", label: "Amber", lightBg: "#eae5d9", darkBg: "#1a1813", lightAccent: "#8c5a18", darkAccent: "#e3b86b" },
  { id: "forest", group: "Classic", label: "Forest", lightBg: "#dde5de", darkBg: "#111b15", lightAccent: "#1f664a", darkAccent: "#7ad2a7" },
  { id: "mono", group: "Classic", label: "Monochrome", lightBg: "#e8e8e6", darkBg: "#151616", lightAccent: "#262827", darkAccent: "#d5d8d5" },
  { id: "mizuiro", group: "Japanese series", label: "Mizuiro", lightBg: "#e8f6fc", darkBg: "#0e1b26", lightAccent: "#1972a4", darkAccent: "#8ce0ff" },
  { id: "sora", group: "Japanese series", label: "Sora", lightBg: "#ebf2fd", darkBg: "#10192b", lightAccent: "#3366b8", darkAccent: "#9ac4ff" },
  { id: "asagi", group: "Japanese series", label: "Asagi", lightBg: "#e6f6f5", darkBg: "#0d1e21", lightAccent: "#14777d", darkAccent: "#7ee8e4" },
  { id: "aizome", group: "Japanese series", label: "Aizome", lightBg: "#eceff9", darkBg: "#111629", lightAccent: "#3d5299", darkAccent: "#a5b8f7" },
  { id: "sakura", group: "Japanese series", label: "Sakura", lightBg: "#faf0f4", darkBg: "#201520", lightAccent: "#b0436e", darkAccent: "#ffbdd6" },
  { id: "matcha", group: "Japanese series", label: "Matcha", lightBg: "#eef6ed", darkBg: "#121e1a", lightAccent: "#447a4c", darkAccent: "#a3e0b2" },
  { id: "kinmokusei", group: "Japanese series", label: "Kinmokusei", lightBg: "#fbf4e8", darkBg: "#211917", lightAccent: "#a85914", darkAccent: "#ffd08a" },
  { id: "sango", group: "Japanese series", label: "Sango", lightBg: "#fcf0ed", darkBg: "#22161a", lightAccent: "#b84a44", darkAccent: "#ffb3a7" },
  { id: "fuji", group: "Japanese series", label: "Fuji", lightBg: "#f2effb", darkBg: "#171426", lightAccent: "#674ea7", darkAccent: "#cbb8ff" },
  { id: "shizuku", group: "Japanese series", label: "Shizuku", lightBg: "#ecf7fa", darkBg: "#0f1d24", lightAccent: "#2b758c", darkAccent: "#9ce6f5" },
];

const CUSTOM_THEME_CSS_VARS = [
  "--canvas", "--surface", "--surface-2", "--surface-3", "--editor-bg",
  "--accent", "--accent-fill", "--accent-fill-hover", "--accent-soft",
  "--accent-line", "--accent-ring", "--on-accent", "--selection",
  "--mark-bg", "--mark-accent", "--dock-bg", "--toast-bg",
];

const THEME_MODES = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

const SYNTAX_THEMES = [
  { id: "default", label: "Botanical" },
  { id: "cool", label: "Cool" },
  { id: "warm", label: "Warm" },
  { id: "contrast", label: "Contrast" },
];

const RADIUS_STYLES = [
  { id: "sharp", label: "Sharp" },
  { id: "soft", label: "Soft" },
  { id: "round", label: "Round" },
];

const UI_FONTS = [
  { id: "googlesans", label: "Google Sans", googleFamily: "", stack: '"Google Sans", system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "poppins", label: "Poppins", googleFamily: "Poppins:wght@300;400;500;600;700", stack: '"Poppins", system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "inter", label: "Inter", googleFamily: "Inter:wght@300..700", stack: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "jakarta", label: "Plus Jakarta Sans", googleFamily: "Plus+Jakarta+Sans:wght@400..700", stack: '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "dmsans", label: "DM Sans", googleFamily: "DM+Sans:opsz,wght@9..40,400..700", stack: '"DM Sans", system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: "system", label: "System UI", googleFamily: "", stack: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  { id: "custom", label: "Upload by your own", googleFamily: "", stack: `"${CUSTOM_UI_FAMILY}", "Google Sans", system-ui, sans-serif` },
];

const CODE_FONTS = [
  { id: "jetbrains", label: "JetBrains Mono", googleFamily: "", stack: '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
  { id: "cascadia", label: "Cascadia Code", googleFamily: "Cascadia+Code:wght@200..700", stack: '"Cascadia Code", "Cascadia Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
  { id: "googlesanscode", label: "Google Sans Code", googleFamily: "Google+Sans+Code:wght@300..800", stack: '"Google Sans Code", ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
  { id: "custom", label: "Upload by your own", googleFamily: "", stack: `"${CUSTOM_CODE_FAMILY}", "JetBrains Mono", ui-monospace, monospace` },
];

const WEIGHT_NAMES = new Map([
  [100, "Thin"],
  [200, "ExtraLight"],
  [300, "Light"],
  [400, "Regular"],
  [500, "Medium"],
  [600, "SemiBold"],
  [700, "Bold"],
  [800, "ExtraBold"],
  [900, "Black"],
]);

const LINE_HEIGHTS = [
  { id: 1.4, label: "Compact" },
  { id: 1.55, label: "Balanced" },
  { id: 1.75, label: "Relaxed" },
];

const TAB_SIZES = [
  { id: 2, label: "2 spaces" },
  { id: 4, label: "4 spaces" },
];

export const PREVIEW_LAYOUTS = [
  { id: "right", label: "Right", iconName: "previewRight" },
  { id: "left", label: "Left", iconName: "previewLeft" },
  { id: "below", label: "Below", iconName: "previewBelow" },
  { id: "above", label: "Above", iconName: "previewAbove" },
];

const LIVE_DELAYS = [
  { id: 180, label: "Instant" },
  { id: 380, label: "Balanced" },
  { id: 700, label: "Calm" },
];

const LANDING_STEPS = [
  { id: "start", label: "First step" },
  { id: "end", label: "Last step" },
];

const DEFAULT_PREFS = {
  themeMode: "system",
  colorTheme: "sage",
  customTheme: null,
  customAccent: "",
  syntaxTheme: "default",
  radius: "soft",
  uiFont: "googlesans",
  uiScale: 1,
  fontFamily: "jetbrains",
  fontSize: 16,
  codeFontWeight: 400,
  customCodeFontName: "",
  customUiFontName: "",
  lineHeight: 1.75,
  tabSize: 4,
  ligatures: true,
  showLineNumbers: true,
  layoutSplit: "right",
  liveMode: true,
  liveDebounceMs: 380,
  defaultStep: "end",
  showArrows: true,
  showInlineStdout: true,
  compactMode: true,
  heapPrimitives: true,
  customKeymap: true,
};

// Older saves stored the split as an orientation; map it onto the preview position.
const LEGACY_LAYOUTS = { horizontal: "right", vertical: "below" };
// Google Sans Flex was both fonts' "flex" choice. The interface now uses Google Sans; code gets
// its monospaced sibling, Google Sans Code, since a proportional font cannot line code up.
const LEGACY_UI_FONTS = new Map([["flex", "googlesans"]]);
const LEGACY_CODE_FONTS = new Map([["flex", "googlesanscode"]]);

const listeners = new Set();
const loadedFontFamilies = new Set();
let cachedPrefs = loadStoredPreferences();
let drawerCleanup = null;

/**
 * Return the option whose id matches, or the first option.
 *
 * Parameters:
 *     Mandatory:
 *         - options (Array): Option records with an id.
 *         - id (any): Id to look for.
 * Returns:
 *     object: The matching option, or options[0].
 */
function findOption(options, id) {
  for (const eachOption of options) {
    if (eachOption.id === id) {
      return eachOption;
    }
  }
  return options[0];
}

/**
 * Keep a value only when it is one of the option ids.
 *
 * Parameters:
 *     Mandatory:
 *         - options (Array): Option records with an id.
 *         - value (any): Candidate value.
 *         - fallback (any): Value used when the candidate is not allowed.
 * Returns:
 *     any: value or fallback.
 */
function pickAllowed(options, value, fallback) {
  for (const eachOption of options) {
    if (eachOption.id === value) {
      return value;
    }
  }
  return fallback;
}

/**
 * Clamp a number into [min, max], using fallback for anything that is not a finite number.
 *
 * Parameters:
 *     Mandatory:
 *         - value (any): Candidate number.
 *         - min (number): Lowest allowed value.
 *         - max (number): Highest allowed value.
 *         - fallback (number): Value used for non-numbers.
 * Returns:
 *     number: The clamped value.
 */
function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, number));
}

/**
 * Validate a partial or stored preferences object onto DEFAULT_PREFS.
 *
 * Parameters:
 *     Mandatory:
 *         - raw (object | null): Candidate preferences map.
 * Returns:
 *     object: Normalized preferences record.
 */
function normalizePreferences(raw) {
  const merged = { ...DEFAULT_PREFS, ...(raw || {}) };

  if (LEGACY_LAYOUTS[merged.layoutSplit]) {
    merged.layoutSplit = LEGACY_LAYOUTS[merged.layoutSplit];
  }
  if (LEGACY_UI_FONTS.has(merged.uiFont)) {
    merged.uiFont = LEGACY_UI_FONTS.get(merged.uiFont);
  }
  if (LEGACY_CODE_FONTS.has(merged.fontFamily)) {
    merged.fontFamily = LEGACY_CODE_FONTS.get(merged.fontFamily);
  }

  merged.themeMode = pickAllowed(THEME_MODES, merged.themeMode, DEFAULT_PREFS.themeMode);
  merged.customTheme = normalizeCustomTheme(merged.customTheme);
  if (merged.colorTheme === "custom" && merged.customTheme) {
    merged.colorTheme = "custom";
  } else {
    merged.colorTheme = pickAllowed(COLOR_THEMES, merged.colorTheme, DEFAULT_PREFS.colorTheme);
  }
  merged.syntaxTheme = pickAllowed(SYNTAX_THEMES, merged.syntaxTheme, DEFAULT_PREFS.syntaxTheme);
  merged.radius = pickAllowed(RADIUS_STYLES, merged.radius, DEFAULT_PREFS.radius);
  merged.uiFont = pickAllowed(UI_FONTS, merged.uiFont, DEFAULT_PREFS.uiFont);
  merged.fontFamily = pickAllowed(CODE_FONTS, merged.fontFamily, DEFAULT_PREFS.fontFamily);
  merged.lineHeight = pickAllowed(LINE_HEIGHTS, Number(merged.lineHeight), DEFAULT_PREFS.lineHeight);
  merged.tabSize = pickAllowed(TAB_SIZES, Number(merged.tabSize), DEFAULT_PREFS.tabSize);
  merged.layoutSplit = pickAllowed(PREVIEW_LAYOUTS, merged.layoutSplit, DEFAULT_PREFS.layoutSplit);
  merged.liveDebounceMs = pickAllowed(LIVE_DELAYS, Number(merged.liveDebounceMs), DEFAULT_PREFS.liveDebounceMs);
  merged.defaultStep = pickAllowed(LANDING_STEPS, merged.defaultStep, DEFAULT_PREFS.defaultStep);

  if (typeof merged.customAccent === "string" && /^#[0-9a-fA-F]{6}$/.test(merged.customAccent)) {
    merged.customAccent = merged.customAccent.toLowerCase();
  } else {
    merged.customAccent = "";
  }

  merged.fontSize = Math.round(clampNumber(merged.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX, DEFAULT_PREFS.fontSize));
  merged.codeFontWeight = Math.round(clampNumber(merged.codeFontWeight, CODE_WEIGHT_MIN, CODE_WEIGHT_MAX, DEFAULT_PREFS.codeFontWeight) / CODE_WEIGHT_STEP) * CODE_WEIGHT_STEP;
  merged.uiScale = Math.round(clampNumber(merged.uiScale, UI_SCALE_MIN, UI_SCALE_MAX, DEFAULT_PREFS.uiScale) * 100) / 100;
  merged.customCodeFontName = sanitizeFontName(merged.customCodeFontName);
  merged.customUiFontName = sanitizeFontName(merged.customUiFontName);

  for (const eachKey of ["ligatures", "showLineNumbers", "liveMode", "showArrows", "showInlineStdout", "compactMode", "heapPrimitives", "customKeymap"]) {
    merged[eachKey] = Boolean(merged[eachKey]);
  }

  return merged;
}

/**
 * Validate a 6-digit hex color string (#rrggbb).
 *
 * Parameters:
 *     Mandatory:
 *         - value (any): Candidate hex color.
 * Returns:
 *     string: Lowercase #rrggbb color or "".
 */
function sanitizeHexColor(value) {
  if (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value.trim())) {
    return value.trim().toLowerCase();
  }
  return "";
}

/**
 * Normalize one light or dark palette mode for an uploaded custom theme.
 *
 * Parameters:
 *     Mandatory:
 *         - rawMode (object | null): Mode color object.
 * Returns:
 *     object | null: Normalized mode palette, or null if required colors are invalid.
 */
function normalizeCustomThemeMode(rawMode) {
  if (!rawMode || typeof rawMode !== "object") {
    return null;
  }
  const canvas = sanitizeHexColor(rawMode.canvas);
  const surface = sanitizeHexColor(rawMode.surface);
  const editorBg = sanitizeHexColor(rawMode.editorBg);
  const accent = sanitizeHexColor(rawMode.accent);
  if (!canvas || !surface || !editorBg || !accent) {
    return null;
  }
  return {
    canvas,
    surface,
    surface2: sanitizeHexColor(rawMode.surface2),
    surface3: sanitizeHexColor(rawMode.surface3),
    editorBg,
    accent,
  };
}

/**
 * Validate and normalize a user-uploaded JSON color theme definition.
 *
 * Parameters:
 *     Mandatory:
 *         - rawTheme (object | null): Parsed custom theme candidate.
 * Returns:
 *     object | null: Normalized { name, light, dark } object, or null when invalid.
 */
function normalizeCustomTheme(rawTheme) {
  if (!rawTheme || typeof rawTheme !== "object") {
    return null;
  }
  const light = normalizeCustomThemeMode(rawTheme.light);
  const dark = normalizeCustomThemeMode(rawTheme.dark);
  if (!light || !dark) {
    return null;
  }
  let name = "Custom theme";
  if (typeof rawTheme.name === "string" && rawTheme.name.trim()) {
    name = rawTheme.name.trim().slice(0, 48);
  }
  return { name, light, dark };
}

/**
 * Parse and validate an uploaded theme JSON string.
 *
 * Parameters:
 *     Mandatory:
 *         - jsonText (string): Raw file contents.
 * Returns:
 *     object: Normalized custom theme definition.
 */
function parseUploadedThemeJson(jsonText) {
  let parsed = null;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("Invalid JSON syntax.");
  }
  const normalized = normalizeCustomTheme(parsed);
  if (!normalized) {
    throw new Error("Theme JSON must include light and dark objects with hex colors: canvas, surface, editorBg, accent.");
  }
  return normalized;
}

/**
 * Clear inline custom color theme tokens so preset CSS variables take effect cleanly.
 *
 * Parameters:
 *     Mandatory:
 *         - rootStyle (CSSStyleDeclaration): Style of <html>.
 */
function clearCustomThemeTokens(rootStyle) {
  for (const eachProp of CUSTOM_THEME_CSS_VARS) {
    rootStyle.removeProperty(eachProp);
  }
}

/**
 * Apply inline CSS custom properties from a user-uploaded custom theme.
 *
 * Parameters:
 *     Mandatory:
 *         - rootStyle (CSSStyleDeclaration): Style of <html>.
 *         - customTheme (object): Normalized custom theme record.
 *         - effectiveTheme (string): "light" or "dark".
 */
function applyCustomThemeTokens(rootStyle, customTheme, effectiveTheme) {
  let palette = customTheme.dark;
  let contrastInk = "#e3e2da";
  let surfaceMixTarget = "white";
  let hoverMixTarget = "white";
  let markFallback = "#1b2420";
  if (effectiveTheme === "light") {
    palette = customTheme.light;
    contrastInk = "#161c1a";
    surfaceMixTarget = "black";
    hoverMixTarget = "black";
    markFallback = "#172024";
  }

  let surface2 = palette.surface2;
  if (!surface2) {
    surface2 = `color-mix(in srgb, ${palette.surface} 92%, ${surfaceMixTarget})`;
  }
  let surface3 = palette.surface3;
  if (!surface3) {
    surface3 = `color-mix(in srgb, ${palette.surface} 82%, ${surfaceMixTarget})`;
  }

  let onAccent = "#f4f3ee";
  if (computeLuminance(palette.accent) > BRIGHT_ACCENT_LUMINANCE) {
    onAccent = "#161c1a";
  }

  rootStyle.setProperty("--canvas", palette.canvas);
  rootStyle.setProperty("--surface", palette.surface);
  rootStyle.setProperty("--surface-2", surface2);
  rootStyle.setProperty("--surface-3", surface3);
  rootStyle.setProperty("--editor-bg", palette.editorBg);
  rootStyle.setProperty("--accent", palette.accent);
  rootStyle.setProperty("--accent-fill", palette.accent);
  rootStyle.setProperty("--accent-fill-hover", `color-mix(in srgb, ${palette.accent} 84%, ${hoverMixTarget})`);
  rootStyle.setProperty("--accent-soft", `color-mix(in srgb, ${palette.accent} 16%, transparent)`);
  rootStyle.setProperty("--accent-line", `color-mix(in srgb, ${palette.accent} 58%, transparent)`);
  rootStyle.setProperty("--accent-ring", `color-mix(in srgb, ${palette.accent} 34%, transparent)`);
  rootStyle.setProperty("--on-accent", onAccent);
  rootStyle.setProperty("--selection", `color-mix(in srgb, ${palette.accent} 24%, transparent)`);
  rootStyle.setProperty("--mark-bg", `color-mix(in srgb, ${palette.canvas} 35%, ${markFallback})`);
  rootStyle.setProperty("--mark-accent", palette.accent);
  rootStyle.setProperty("--dock-bg", `color-mix(in srgb, ${palette.surface} 88%, transparent)`);
  rootStyle.setProperty("--toast-bg", `color-mix(in srgb, ${palette.surface} 72%, ${contrastInk})`);
}

/**
 * Load, validate, persist, and activate an uploaded custom theme JSON file.
 *
 * Parameters:
 *     Mandatory:
 *         - file (File): Selected .json theme file.
 */
async function handleCustomThemeUpload(file) {
  if (!file) {
    return;
  }
  try {
    const rawText = await file.text();
    const customTheme = parseUploadedThemeJson(rawText);
    updatePreferences({ customTheme, colorTheme: "custom", customAccent: "" });
    toast(`Loaded theme: ${customTheme.name}`);
  } catch (err) {
    toast(err.message || "Could not load theme JSON.", { isError: true });
  }
}

/**
 * Clear an uploaded custom theme and fall back to Sage if it was active.
 */
function removeCustomTheme() {
  let nextColorTheme = cachedPrefs.colorTheme;
  if (nextColorTheme === "custom") {
    nextColorTheme = DEFAULT_PREFS.colorTheme;
  }
  updatePreferences({ customTheme: null, colorTheme: nextColorTheme });
}

/**
 * Download an editable sample JSON theme template for user customization.
 */
function downloadThemeTemplate() {
  const sample = {
    name: "Mizuiro Paper",
    light: {
      canvas: "#dfebf4",
      surface: "#edf5fb",
      surface2: "#e1edf7",
      surface3: "#cddfed",
      editorBg: "#f5fafe",
      accent: "#296999",
    },
    dark: {
      canvas: "#121a22",
      surface: "#1a2531",
      surface2: "#223140",
      surface3: "#2c3f52",
      editorBg: "#0e151c",
      accent: "#8bc9f0",
    },
  };
  downloadText("optmentor-theme.json", `${JSON.stringify(sample, null, 2)}\n`, "application/json");
}

/**
 * Truncate and clean a stored uploaded font filename.
 *
 * Parameters:
 *     Mandatory:
 *         - rawName (string): Raw filename string from the file picker.
 * Returns:
 *     string: Sanitized font filename capped at 120 characters.
 */
function sanitizeFontName(rawName) {
  if (typeof rawName !== "string") {
    return "";
  }
  return rawName.trim().slice(0, 120);
}

/**
 * Resolve CSS FontFace family name for a custom font slot ("code" or "ui").
 *
 * Parameters:
 *     Mandatory:
 *         - slot (string): Font slot identifier ("code" or "ui").
 * Returns:
 *     string: Registered FontFace family name.
 */
function getCustomFontFamily(slot) {
  if (slot === "ui") {
    return CUSTOM_UI_FAMILY;
  }
  return CUSTOM_CODE_FAMILY;
}

/**
 * Open the IndexedDB database used for persisted uploaded font binaries.
 */
function openFontDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(CUSTOM_FONT_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CUSTOM_FONT_STORE)) {
        db.createObjectStore(CUSTOM_FONT_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Font DB failed"));
  });
}

/**
 * Store an uploaded custom font ArrayBuffer in IndexedDB.
 *
 * Parameters:
 *     Mandatory:
 *         - slot (string): Target font slot ("code" or "ui").
 *         - name (string): Uploaded filename.
 *         - buffer (ArrayBuffer): Raw font file bytes.
 * Returns:
 *     Promise<void>: Resolves when IndexedDB write finishes.
 */
async function saveCustomFontRecord(slot, name, buffer) {
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(CUSTOM_FONT_STORE, "readwrite");
    transaction.objectStore(CUSTOM_FONT_STORE).put({ name, buffer }, slot);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Could not save font"));
  });
}

/**
 * Load a persisted custom font record from IndexedDB.
 *
 * Parameters:
 *     Mandatory:
 *         - slot (string): Target font slot ("code" or "ui").
 * Returns:
 *     Promise<object | null>: Stored { name, buffer } entry or null.
 */
async function loadCustomFontRecord(slot) {
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(CUSTOM_FONT_STORE, "readonly");
    const storeRequest = transaction.objectStore(CUSTOM_FONT_STORE).get(slot);
    storeRequest.onsuccess = () => resolve(storeRequest.result || null);
    storeRequest.onerror = () => reject(storeRequest.error || new Error("Could not read font"));
  });
}

/**
 * Delete a persisted custom font record from IndexedDB.
 *
 * Parameters:
 *     Mandatory:
 *         - slot (string): Target font slot ("code" or "ui").
 */
async function deleteCustomFontRecord(slot) {
  try {
    const db = await openFontDb();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(CUSTOM_FONT_STORE, "readwrite");
      transaction.objectStore(CUSTOM_FONT_STORE).delete(slot);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("Could not remove font"));
    });
  } catch {
    // Ignore storage removal errors.
  }
}

/**
 * Load an ArrayBuffer into document.fonts for the target slot ("code" or "ui").
 *
 * Parameters:
 *     Mandatory:
 *         - slot (string): Target font slot ("code" or "ui").
 *         - buffer (ArrayBuffer): Raw font binary data.
 * Returns:
 *     Promise<boolean>: True once registered in document.fonts.
 */
async function registerCustomFontFace(slot, buffer) {
  const family = getCustomFontFamily(slot);
  for (const existingFace of Array.from(document.fonts)) {
    if (existingFace.family === family || existingFace.family === `"${family}"`) {
      document.fonts.delete(existingFace);
    }
  }
  const face = new FontFace(family, buffer, { weight: "100 900" });
  const loadedFace = await face.load();
  document.fonts.add(loadedFace);
  return true;
}

/**
 * Validate, persist, and activate an uploaded font file (.ttf/.otf/.woff/.woff2).
 *
 * Parameters:
 *     Mandatory:
 *         - slot (string): Target font slot ("code" or "ui").
 *         - file (File | null): Selected font file from input.
 */
async function handleCustomFontUpload(slot, file) {
  if (!file) {
    return;
  }
  try {
    const buffer = await file.arrayBuffer();
    await registerCustomFontFace(slot, buffer);
    await saveCustomFontRecord(slot, file.name, buffer);
    if (slot === "ui") {
      updatePreferences({ uiFont: "custom", customUiFontName: file.name });
    } else {
      updatePreferences({ fontFamily: "custom", customCodeFontName: file.name });
    }
    toast(`Loaded font: ${file.name}`);
  } catch {
    toast("Could not load font file. Try .ttf, .otf, .woff, or .woff2.", { isError: true });
  }
}

/**
 * Clear an uploaded custom font and restore the slot back to its default font.
 *
 * Parameters:
 *     Mandatory:
 *         - slot (string): Target font slot ("code" or "ui").
 */
async function removeCustomFont(slot) {
  await deleteCustomFontRecord(slot);
  const family = getCustomFontFamily(slot);
  for (const existingFace of Array.from(document.fonts)) {
    if (existingFace.family === family || existingFace.family === `"${family}"`) {
      document.fonts.delete(existingFace);
    }
  }
  if (slot === "ui") {
    updatePreferences({ uiFont: DEFAULT_PREFS.uiFont, customUiFontName: "" });
  } else {
    updatePreferences({ fontFamily: DEFAULT_PREFS.fontFamily, customCodeFontName: "" });
  }
}

/**
 * Restore any previously uploaded custom fonts from IndexedDB at startup.
 */
async function restoreSavedCustomFonts() {
  for (const eachSlot of ["code", "ui"]) {
    try {
      const record = await loadCustomFontRecord(eachSlot);
      if (record && record.buffer) {
        await registerCustomFontFace(eachSlot, record.buffer);
      }
    } catch {
      // Ignore startup font restore failures.
    }
  }
}

restoreSavedCustomFonts();

/**
 * Load stored preferences, migrating the v1 theme and studio keys when no v2 record exists.
 *
 * Returns:
 *     object: Normalized preferences.
 */
function loadStoredPreferences() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      return normalizePreferences(JSON.parse(raw));
    }

    const migrated = {};
    const prevRaw = localStorage.getItem(PREV_PREFS_STORAGE_KEY);
    if (prevRaw) {
      const prev = JSON.parse(prevRaw);
      if (prev && typeof prev === "object") {
        // Carry over personal appearance preferences only; activate v3 typography/live defaults cleanly.
        for (const eachKey of ["themeMode", "colorTheme", "customTheme", "customAccent", "syntaxTheme", "radius", "uiFont", "uiScale", "fontFamily", "codeFontWeight", "customCodeFontName", "customUiFontName", "layoutSplit"]) {
          if (eachKey in prev) {
            migrated[eachKey] = prev[eachKey];
          }
        }
        return normalizePreferences(migrated);
      }
    }

    const legacyTheme = localStorage.getItem(LEGACY_THEME_KEY);
    if (legacyTheme === "light" || legacyTheme === "dark") {
      migrated.themeMode = legacyTheme;
    }

    const legacyStudio = JSON.parse(localStorage.getItem(LEGACY_STUDIO_PREFS_KEY) || "null");
    if (legacyStudio && typeof legacyStudio === "object") {
      for (const eachKey of ["liveMode", "compactMode", "heapPrimitives"]) {
        if (eachKey in legacyStudio) {
          migrated[eachKey] = legacyStudio[eachKey];
        }
      }
    }

    return normalizePreferences(migrated);
  } catch {
    return normalizePreferences({});
  }
}

/**
 * Save preferences to localStorage; a full or blocked storage keeps them for this visit only.
 *
 * Parameters:
 *     Mandatory:
 *         - prefs (object): Normalized preferences.
 */
function persistPreferences(prefs) {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Private mode or a full quota: the choice still applies until the tab closes.
  }
}

/**
 * Compute the relative WCAG luminance of a #rrggbb color.
 *
 * Parameters:
 *     Mandatory:
 *         - hexColor (string): Color such as "#3f675a".
 * Returns:
 *     number: Luminance from 0 (black) to 1 (white).
 */
function computeLuminance(hexColor) {
  const toLinear = (channel) => {
    if (channel <= 0.03928) {
      return channel / 12.92;
    }
    return Math.pow((channel + 0.055) / 1.055, 2.4);
  };

  const red = toLinear(parseInt(hexColor.slice(1, 3), 16) / 255);
  const green = toLinear(parseInt(hexColor.slice(3, 5), 16) / 255);
  const blue = toLinear(parseInt(hexColor.slice(5, 7), 16) / 255);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * Return the background and accent a color theme uses in light or dark mode.
 *
 * Parameters:
 *     Mandatory:
 *         - theme (object): Entry of COLOR_THEMES.
 *         - mode (string): "light" or "dark".
 * Returns:
 *     object: { background, accent } hex colors.
 */
function getThemeColors(theme, mode) {
  if (mode === "light") {
    return { background: theme.lightBg, accent: theme.lightAccent };
  }
  return { background: theme.darkBg, accent: theme.darkAccent };
}

/**
 * Link a Google Fonts stylesheet the first time a non-bundled font is chosen.
 *
 * Parameters:
 *     Mandatory:
 *         - font (object): Entry of UI_FONTS or CODE_FONTS.
 */
function ensureGoogleFontLoaded(font) {
  if (!font.googleFamily || loadedFontFamilies.has(font.googleFamily)) {
    return;
  }

  loadedFontFamilies.add(font.googleFamily);
  document.head.append(h("link", { rel: "stylesheet", href: GOOGLE_FONTS_CSS + font.googleFamily }));
}

/**
 * Set or clear the inline accent tokens that a custom accent color overrides.
 *
 * Parameters:
 *     Mandatory:
 *         - rootStyle (CSSStyleDeclaration): Style of <html>.
 *         - hex (string): Custom accent, or "" to fall back to the theme preset.
 *         - effectiveTheme (string): "light" or "dark".
 */
function applyCustomAccent(rootStyle, hex, effectiveTheme) {
  const accentKeys = ["--accent", "--accent-fill", "--accent-fill-hover", "--accent-soft", "--accent-line", "--accent-ring", "--on-accent", "--selection", "--mark-accent"];
  if (!hex) {
    for (const eachKey of accentKeys) {
      rootStyle.removeProperty(eachKey);
    }
    return;
  }

  let onAccent = "#f4f3ee";
  if (computeLuminance(hex) > BRIGHT_ACCENT_LUMINANCE) {
    onAccent = "#161c1a";
  }
  let hoverMixTarget = "black";
  if (effectiveTheme === "dark") {
    hoverMixTarget = "white";
  }

  rootStyle.setProperty("--accent", hex);
  rootStyle.setProperty("--accent-fill", hex);
  rootStyle.setProperty("--accent-fill-hover", `color-mix(in srgb, ${hex} 84%, ${hoverMixTarget})`);
  rootStyle.setProperty("--accent-soft", `color-mix(in srgb, ${hex} 16%, transparent)`);
  rootStyle.setProperty("--accent-line", `color-mix(in srgb, ${hex} 58%, transparent)`);
  rootStyle.setProperty("--accent-ring", `color-mix(in srgb, ${hex} 34%, transparent)`);
  rootStyle.setProperty("--on-accent", onAccent);
  rootStyle.setProperty("--selection", `color-mix(in srgb, ${hex} 24%, transparent)`);
  rootStyle.setProperty("--mark-accent", hex);
}

/**
 * Resolve the effective "light" or "dark" polarity of a themeMode preference.
 *
 * Parameters:
 *     Mandatory:
 *         - themeMode (string): "system" | "light" | "dark".
 * Returns:
 *     string: "light" or "dark".
 */
export function resolveThemeMode(themeMode) {
  if (themeMode === "light" || themeMode === "dark") {
    return themeMode;
  }
  if (SYSTEM_LIGHT_QUERY.matches) {
    return "light";
  }
  return "dark";
}

/**
 * Return a copy of the current preferences.
 *
 * Returns:
 *     object: Preferences snapshot.
 */
export function getPreferences() {
  return { ...cachedPrefs };
}

/**
/**
 * Resolve the swatch metadata entry for either a built-in theme or an uploaded JSON theme.
 *
 * Parameters:
 *     Mandatory:
 *         - prefs (object): Preferences snapshot.
 * Returns:
 *     object: Swatch entry { id, label, lightBg, darkBg, lightAccent, darkAccent }.
 */
function resolveThemeEntry(prefs) {
  if (prefs.colorTheme === "custom" && prefs.customTheme) {
    return {
      id: "custom",
      label: prefs.customTheme.name,
      lightBg: prefs.customTheme.light.canvas,
      darkBg: prefs.customTheme.dark.canvas,
      lightAccent: prefs.customTheme.light.accent,
      darkAccent: prefs.customTheme.dark.accent,
    };
  }
  return findOption(COLOR_THEMES, prefs.colorTheme);
}

/**
 * Apply preferences to <html>: data attributes for themes and CSS variables for fonts and sizes.
 * The editor's pixel line height is computed in CSS from --code-size and --code-line-ratio.
 *
 * Parameters:
 *     Optional:
 *         - prefs (object): Preferences snapshot to apply, e.g. a theme being previewed.
 *     Default:
 *         - prefs: the saved preferences
 */
export function applyPreferencesToDom(prefs = cachedPrefs) {
  const rootEl = document.documentElement;
  const rootStyle = rootEl.style;
  const effectiveTheme = resolveThemeMode(prefs.themeMode);
  const themeEntry = resolveThemeEntry(prefs);
  const themeColors = getThemeColors(themeEntry, effectiveTheme);
  const uiFont = findOption(UI_FONTS, prefs.uiFont);
  const codeFont = findOption(CODE_FONTS, prefs.fontFamily);

  rootEl.dataset.theme = effectiveTheme;
  rootEl.dataset.colorTheme = prefs.colorTheme;
  rootEl.dataset.syntaxTheme = prefs.syntaxTheme;
  rootEl.dataset.radius = prefs.radius;

  clearCustomThemeTokens(rootStyle);
  if (prefs.colorTheme === "custom" && prefs.customTheme) {
    applyCustomThemeTokens(rootStyle, prefs.customTheme, effectiveTheme);
  }

  const metaTheme = document.getElementById("theme-color");
  if (metaTheme) {
    metaTheme.content = themeColors.background;
  }

  let ligatures = "none";
  if (prefs.ligatures) {
    ligatures = "normal";
  }

  ensureGoogleFontLoaded(uiFont);
  ensureGoogleFontLoaded(codeFont);
  rootStyle.fontSize = `${Math.round(prefs.uiScale * 100)}%`;
  rootStyle.setProperty("--font-ui", uiFont.stack);
  rootStyle.setProperty("--font-code", codeFont.stack);
  rootStyle.setProperty("--code-size", `${prefs.fontSize}px`);
  rootStyle.setProperty("--code-weight", String(prefs.codeFontWeight));
  rootStyle.setProperty("--code-line-ratio", String(prefs.lineHeight));
  rootStyle.setProperty("--code-ligatures", ligatures);
  rootStyle.setProperty("--editor-tab-size", String(prefs.tabSize));
  applyCustomAccent(rootStyle, prefs.customAccent, effectiveTheme);
}

/**
 * Merge a patch into the preferences, save, update the page, and notify subscribers.
 *
 * Parameters:
 *     Mandatory:
 *         - patch (object): Keys to change, e.g. { fontSize: 16 }.
 * Returns:
 *     object: The updated preferences.
 */
export function updatePreferences(patch) {
  cachedPrefs = normalizePreferences({ ...cachedPrefs, ...patch });
  persistPreferences(cachedPrefs);
  applyPreferencesToDom(cachedPrefs);

  const snapshot = getPreferences();
  for (const eachListener of listeners) {
    eachListener(snapshot);
  }
  return snapshot;
}

/**
 * Register a callback for preference changes.
 *
 * Parameters:
 *     Mandatory:
 *         - listener (Function): Receives the updated preferences.
 * Returns:
 *     Function: Unsubscribe callback.
 */
export function subscribePreferences(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Change the code font size by delta pixels, within the allowed range.
 *
 * Parameters:
 *     Mandatory:
 *         - delta (number): Pixels to add, e.g. 1 or -1.
 * Returns:
 *     number: The new font size.
 */
export function adjustFontSize(delta) {
  return updatePreferences({ fontSize: cachedPrefs.fontSize + delta }).fontSize;
}

/**
 * Change the interface zoom by delta, within the allowed range.
 *
 * Parameters:
 *     Mandatory:
 *         - delta (number): Fraction to add, e.g. 0.1 for +10%.
 * Returns:
 *     number: The new zoom factor.
 */
export function adjustUiScale(delta) {
  return updatePreferences({ uiScale: cachedPrefs.uiScale + delta }).uiScale;
}

/**
 * Reset the code font size and interface zoom to their defaults.
 *
 * Returns:
 *     object: The updated preferences.
 */
export function resetZoom() {
  return updatePreferences({ fontSize: DEFAULT_PREFS.fontSize, uiScale: DEFAULT_PREFS.uiScale });
}

/**
 * Open the theme quick pick (Ctrl+`). Arrow keys preview each theme on the live page;
 * Escape restores the saved one.
 *
 * Parameters:
 *     Optional:
 *         - options (object): { onCustomize } opens the full Customize drawer.
 * Returns:
 *     Promise<void>
 */
export async function openThemePicker(options = {}) {
  const startPrefs = getPreferences();
  const startMode = resolveThemeMode(startPrefs.themeMode);
  const items = [];

  const themeOptions = [];
  if (startPrefs.customTheme) {
    themeOptions.push({
      id: "custom",
      label: `${startPrefs.customTheme.name} (Custom)`,
      lightBg: startPrefs.customTheme.light.canvas,
      darkBg: startPrefs.customTheme.dark.canvas,
      lightAccent: startPrefs.customTheme.light.accent,
      darkAccent: startPrefs.customTheme.dark.accent,
    });
  }
  for (const eachBuiltIn of COLOR_THEMES) {
    themeOptions.push(eachBuiltIn);
  }

  for (const eachMode of ["dark", "light"]) {
    let group = "Dark themes";
    if (eachMode === "light") {
      group = "Light themes";
    }

    for (const eachTheme of themeOptions) {
      const colors = getThemeColors(eachTheme, eachMode);
      let detail = "";
      if (eachTheme.id === startPrefs.colorTheme && eachMode === startMode) {
        detail = "Current";
      }
      items.push({
        id: `${eachTheme.id}:${eachMode}`,
        label: eachTheme.label,
        detail,
        group,
        patch: { colorTheme: eachTheme.id, themeMode: eachMode, customAccent: "" },
        leading: h("span", { class: "swatch-chip", style: { background: colors.background } },
          h("span", { class: "swatch-dot", style: { background: colors.accent } })),
      });
    }
  }

  items.push({
    id: "system",
    label: "Match system light or dark",
    group: "More",
    patch: { themeMode: "system" },
    leading: icon("settings", 17),
  });
  if (options.onCustomize) {
    items.push({
      id: "customize",
      label: "Customize fonts, colors and layout",
      detail: "Ctrl+Shift+Alt+S",
      group: "More",
      leading: icon("sliders", 17),
    });
  }

  const picked = await quickPick({
    items,
    placeholder: "Select color theme",
    activeId: `${startPrefs.colorTheme}:${startMode}`,
    onActiveChange: (item) => {
      if (item.patch) {
        applyPreferencesToDom({ ...startPrefs, ...item.patch });
      }
    },
  });

  applyPreferencesToDom(cachedPrefs);
  if (!picked) {
    return;
  }
  if (picked.id === "customize") {
    options.onCustomize();
    return;
  }
  updatePreferences(picked.patch);
}

/**
 * Close the Customize drawer if it is open.
 */
export function closeCustomizerDrawer() {
  if (drawerCleanup) {
    drawerCleanup();
    drawerCleanup = null;
  }
}

/**
 * Open the Customize drawer, or close it when it is already open. The drawer is built once and
 * every control re-syncs from the preferences on change, so sliders keep working mid-drag.
 *
 * Parameters:
 *     Optional:
 *         - options (object): { onOpenShortcuts } shows the keyboard shortcuts sheet.
 */
export function openCustomizerDrawer(options = {}) {
  if (drawerCleanup) {
    closeCustomizerDrawer();
    return;
  }

  const root = document.getElementById("modal-root") || document.body;
  const previousFocus = document.activeElement;
  const syncers = [];

  const appearanceSection = h("section", { class: "customizer-section" },
    h("h3", {}, "Appearance"),
    buildField("Mode", buildSegmented("themeMode", THEME_MODES, "Light or dark mode", syncers)),
    buildField("Color theme", buildThemeSwatches(syncers)),
    buildField("Accent color", buildAccentPicker(syncers)),
    buildField("Syntax colors", buildSegmented("syntaxTheme", SYNTAX_THEMES, "Syntax colors", syncers)),
    buildField("Corners", buildSegmented("radius", RADIUS_STYLES, "Corner style", syncers)),
    buildField("Interface font", buildFontPicker("ui", "uiFont", "customUiFontName", UI_FONTS, "Interface font", syncers)),
    buildField("Interface zoom", buildSlider("uiScale", {
      min: UI_SCALE_MIN,
      max: UI_SCALE_MAX,
      step: UI_SCALE_STEP,
      label: "interface zoom",
      formatValue: (value) => `${Math.round(value * 100)}%`,
    }, syncers)));

  const editorSection = h("section", { class: "customizer-section" },
    h("h3", {}, "Editor"),
    buildField("Code font", buildFontPicker("code", "fontFamily", "customCodeFontName", CODE_FONTS, "Code font", syncers)),
    buildField("Code weight", buildSlider("codeFontWeight", {
      min: CODE_WEIGHT_MIN,
      max: CODE_WEIGHT_MAX,
      step: CODE_WEIGHT_STEP,
      label: "code font weight",
      formatValue: formatWeightLabel,
    }, syncers)),
    buildField("Font size", buildSlider("fontSize", {
      min: FONT_SIZE_MIN,
      max: FONT_SIZE_MAX,
      step: 1,
      label: "code font size",
      editableNumber: true,
      unit: "px",
      formatValue: (value) => `${value} px`,
    }, syncers)),
    buildField("Line height", buildSegmented("lineHeight", LINE_HEIGHTS, "Line height", syncers)),
    buildField("Indent", buildSegmented("tabSize", TAB_SIZES, "Indent width", syncers)),
    buildSwitch("Font ligatures", "ligatures", syncers, "Joins symbols like != and -> in JetBrains Mono and Cascadia Code"),
    buildSwitch("Line numbers", "showLineNumbers", syncers));

  const liveSection = h("section", { class: "customizer-section" },
    h("h3", {}, "Live preview"),
    buildSwitch("Live preview", "liveMode", syncers, "Re-runs your code and redraws memory as you type"),
    buildField("Update delay", buildSegmented("liveDebounceMs", LIVE_DELAYS, "Update delay", syncers)),
    buildField("Preview position", buildSegmented("layoutSplit", PREVIEW_LAYOUTS, "Preview position", syncers)),
    buildField("Open at", buildSegmented("defaultStep", LANDING_STEPS, "Step shown after each run", syncers)),
    buildSwitch("Pointer arrows", "showArrows", syncers),
    buildSwitch("Print output above frames", "showInlineStdout", syncers),
    buildSwitch("Show values inline", "compactMode", syncers, "Lists and dicts appear inside frames instead of as objects"),
    buildSwitch("Numbers and strings as objects", "heapPrimitives", syncers));

  const keyboardSection = h("section", { class: "customizer-section" },
    h("h3", {}, "Keyboard"),
    buildSwitch("Custom keymap", "customKeymap", syncers, "Ctrl+R preview, Ctrl+J delete line, Alt+arrows move the preview"));
  if (options.onOpenShortcuts) {
    keyboardSection.append(
      h("button", {
        type: "button",
        class: "btn btn-outline btn-sm customizer-wide-btn",
        onclick: () => {
          closeCustomizerDrawer();
          options.onOpenShortcuts();
        },
      }, icon("keyboard", 16), "Show all shortcuts"),
    );
  }

  const closeBtn = h("button", {
    type: "button",
    class: "btn btn-sm btn-icon",
    "aria-label": "Close Customize",
    onclick: () => closeCustomizerDrawer(),
  }, icon("close", 18));
  const drawerBody = h("div", { class: "customizer-body" }, appearanceSection, editorSection, liveSection, keyboardSection);
  const drawer = h("aside", {
    class: "customizer-drawer",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "customizer-title",
  },
  h("header", { class: "customizer-header" },
    h("h2", { id: "customizer-title" }, "Customize"),
    closeBtn),
  drawerBody,
  h("footer", { class: "customizer-footer" },
    h("button", {
      type: "button",
      class: "btn btn-sm",
      onclick: () => updatePreferences({ ...DEFAULT_PREFS }),
    }, "Reset all"),
    h("button", {
      type: "button",
      class: "btn btn-primary btn-sm",
      onclick: () => closeCustomizerDrawer(),
    }, "Done")));

  const backdrop = h("div", {
    class: "customizer-backdrop",
    onpointerdown: (event) => {
      if (event.target === backdrop) {
        closeCustomizerDrawer();
      }
    },
  }, drawer);

  const syncAll = (prefs) => {
    for (const eachSync of syncers) {
      eachSync(prefs);
    }
  };
  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeCustomizerDrawer();
    }
  };

  syncAll(cachedPrefs);
  const unsubscribe = subscribePreferences(syncAll);
  document.addEventListener("keydown", onKeyDown);
  root.append(backdrop);
  closeBtn.focus();

  drawerCleanup = () => {
    document.removeEventListener("keydown", onKeyDown);
    unsubscribe();
    removeWithExit(backdrop);
    if (previousFocus && typeof previousFocus.focus === "function") {
      previousFocus.focus();
    }
  };
}

/**
 * Wrap a control with its visible label.
 *
 * Parameters:
 *     Mandatory:
 *         - label (string): Visible label, e.g. "Font size".
 *         - control (HTMLElement): The input or group it describes.
 * Returns:
 *     HTMLElement: The field.
 */
function buildField(label, control) {
  return h("div", { class: "customizer-field" }, h("span", { class: "customizer-label" }, label), control);
}

/**
 * Build a segmented control whose buttons set one preference. The selection pill slides to each
 * new choice, and a light / dark switch cross-fades the page as the toolbar's theme button does.
 *
 * Parameters:
 *     Mandatory:
 *         - prefKey (string): Preference the buttons set, e.g. "themeMode".
 *         - options (Array): [{ id, label, iconName? }]; id is the stored value.
 *         - ariaLabel (string): Accessible name of the group.
 *         - syncers (Array): Collects the callback that marks the pressed button.
 * Returns:
 *     HTMLElement: The segmented control.
 */
function buildSegmented(prefKey, options, ariaLabel, syncers) {
  const group = h("div", { class: "seg-control", role: "group", "aria-label": ariaLabel });
  const buttons = [];

  for (const eachOption of options) {
    let iconNode = null;
    if (eachOption.iconName) {
      iconNode = icon(eachOption.iconName, 17);
    }
    const button = h("button", {
      type: "button",
      class: "seg-control-btn",
      "aria-pressed": "false",
      onclick: () => {
        const patch = { [prefKey]: eachOption.id };
        // Every colour on the page changes at once; a cross-fade keeps the jump in brightness soft.
        if (prefKey === "themeMode") {
          withViewTransition(() => updatePreferences(patch));
          return;
        }
        updatePreferences(patch);
      },
    }, iconNode, h("span", {}, eachOption.label));
    buttons.push(button);
    group.append(button);
  }

  syncers.push((prefs) => {
    const previousBtn = group.querySelector('[aria-pressed="true"]');
    let pressedBtn = null;
    for (const [index, eachOption] of options.entries()) {
      const isPressed = prefs[prefKey] === eachOption.id;
      buttons[index].setAttribute("aria-pressed", String(isPressed));
      if (isPressed) {
        pressedBtn = buttons[index];
      }
    }
    if (pressedBtn) {
      glideSelection(previousBtn, pressedBtn);
    }
  });
  return group;
}

/**
 * Build a switch row for a boolean preference.
 *
 * Parameters:
 *     Mandatory:
 *         - label (string): Visible label.
 *         - prefKey (string): Boolean preference it toggles.
 *         - syncers (Array): Collects the callback that updates the checked state.
 *     Optional:
 *         - hint (string): One line explaining the effect.
 *     Default:
 *         - hint: ""
 * Returns:
 *     HTMLLabelElement: The row.
 */
function buildSwitch(label, prefKey, syncers, hint = "") {
  const input = h("input", {
    type: "checkbox",
    class: "switch",
    role: "switch",
    onchange: () => updatePreferences({ [prefKey]: input.checked }),
  });
  syncers.push((prefs) => {
    input.checked = prefs[prefKey];
  });

  const text = h("span", { class: "toggle-text" }, h("span", { class: "customizer-label" }, label));
  if (hint) {
    text.append(h("span", { class: "customizer-hint" }, hint));
  }
  return h("label", { class: "toggle-row" }, text, input);
}

/**
 * Format a numeric CSS font weight (100..900) as a readable label.
 *
 * Parameters:
 *     Mandatory:
 *         - weight (number): Numeric CSS font weight value.
 * Returns:
 *     string: Display label such as "400 Regular".
 */
function formatWeightLabel(weight) {
  const name = WEIGHT_NAMES.get(weight) || "";
  if (name) {
    return `${weight} ${name}`;
  }
  return String(weight);
}

/**
 * Build a slider with minus/plus buttons and either a live text readout or direct number box.
 *
 * Parameters:
 *     Mandatory:
 *         - prefKey (string): Numeric preference, e.g. "fontSize".
 *         - config (object): { min, max, step, label, formatValue, editableNumber?, unit? }.
 *         - syncers (Array): Collects the callback that moves the thumb and readout.
 * Returns:
 *     HTMLElement: The slider row.
 */
function buildSlider(prefKey, config, syncers) {
  const { min, max, step, label, formatValue, editableNumber = false, unit = "" } = config;
  const slider = h("input", {
    type: "range",
    min,
    max,
    step,
    "aria-label": label,
    oninput: () => updatePreferences({ [prefKey]: Number(slider.value) }),
  });
  const nudge = (direction) => {
    updatePreferences({ [prefKey]: cachedPrefs[prefKey] + direction * step });
  };

  let readoutNode = null;
  if (editableNumber) {
    const numInput = h("input", {
      type: "number",
      class: "slider-num-input num",
      min,
      max,
      step,
      "aria-label": `${label} number`,
      oninput: () => {
        const parsed = Number(numInput.value);
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          updatePreferences({ [prefKey]: parsed });
        }
      },
      onchange: () => {
        const parsed = Number(numInput.value);
        const clamped = Math.round(clampNumber(parsed, min, max, cachedPrefs[prefKey]));
        numInput.value = String(clamped);
        updatePreferences({ [prefKey]: clamped });
      },
    });
    let unitSpan = null;
    if (unit) {
      unitSpan = h("span", { class: "small muted" }, unit);
    }
    readoutNode = h("div", { class: "slider-num-wrap" }, numInput, unitSpan);
    syncers.push((prefs) => {
      slider.value = String(prefs[prefKey]);
      if (document.activeElement !== numInput) {
        numInput.value = String(prefs[prefKey]);
      }
    });
  } else {
    const readout = h("output", { class: "slider-value num" });
    readoutNode = readout;
    syncers.push((prefs) => {
      slider.value = String(prefs[prefKey]);
      readout.textContent = formatValue(prefs[prefKey]);
    });
  }

  return h("div", { class: "slider-row" },
    h("button", {
      type: "button",
      class: "btn btn-sm btn-icon",
      "aria-label": `Decrease ${label}`,
      onclick: () => nudge(-1),
    }, icon("minus", 16)),
    slider,
    h("button", {
      type: "button",
      class: "btn btn-sm btn-icon",
      "aria-label": `Increase ${label}`,
      onclick: () => nudge(1),
    }, icon("plus", 16)),
    readoutNode);
}

/**
 * Build a font family select coupled with a local font file uploader (.ttf/.otf/.woff/.woff2).
 *
 * Parameters:
 *     Mandatory:
 *         - slot (string): "code" or "ui".
 *         - prefKey (string): Font choice preference ("fontFamily" or "uiFont").
 *         - namePrefKey (string): Stored uploaded filename preference.
 *         - options (Array): Font options list containing a "custom" option.
 *         - ariaLabel (string): Accessible select label.
 *         - syncers (Array): Collects UI update callback.
 * Returns:
 *     HTMLElement: Font picker container.
 */
function buildFontPicker(slot, prefKey, namePrefKey, options, ariaLabel, syncers) {
  const fileInput = h("input", {
    type: "file",
    accept: ".ttf,.otf,.woff,.woff2",
    hidden: true,
    onchange: () => {
      const pickedFile = fileInput.files[0];
      fileInput.value = "";
      if (pickedFile) {
        handleCustomFontUpload(slot, pickedFile);
      }
    },
  });

  const select = h("select", {
    "aria-label": ariaLabel,
    onchange: () => {
      if (select.value === "custom" && !cachedPrefs[namePrefKey]) {
        select.value = cachedPrefs[prefKey];
        fileInput.click();
        return;
      }
      updatePreferences({ [prefKey]: select.value });
    },
  });
  for (const eachOption of options) {
    select.append(h("option", { value: eachOption.id }, eachOption.label));
  }

  const fileNameLabel = h("span", { class: "font-upload-name" }, "");
  const uploadBtn = h("button", {
    type: "button",
    class: "btn btn-sm",
    onclick: () => fileInput.click(),
  }, icon("upload", 16), "Upload…");
  const removeBtn = h("button", {
    type: "button",
    class: "btn btn-sm btn-icon",
    "aria-label": "Remove uploaded font",
    title: "Remove uploaded font",
    onclick: () => removeCustomFont(slot),
  }, icon("close", 16));
  const uploadRow = h("div", { class: "font-upload-row", hidden: true }, fileNameLabel, uploadBtn, removeBtn);

  syncers.push((prefs) => {
    select.value = prefs[prefKey];
    const savedName = prefs[namePrefKey];
    const shouldShowRow = prefs[prefKey] === "custom" || Boolean(savedName);
    uploadRow.hidden = !shouldShowRow;
    if (savedName) {
      fileNameLabel.textContent = savedName;
      removeBtn.hidden = false;
    } else {
      fileNameLabel.textContent = "Choose a .ttf, .otf, .woff or .woff2 file";
      removeBtn.hidden = true;
    }
  });

  return h("div", { class: "font-picker-wrap" }, select, uploadRow, fileInput);
}

/**
 * Build grouped color theme swatches (Classic + Japanese series) and a JSON custom theme uploader.
 *
 * Parameters:
 *     Mandatory:
 *         - syncers (Array): Collects the callback that recolors and marks the swatches.
 * Returns:
 *     HTMLElement: Swatch groups and upload controls.
 */
function buildThemeSwatches(syncers) {
  const container = h("div", { class: "swatch-sections", role: "group", "aria-label": "Color theme" });
  const entries = [];
  const groups = new Map();

  for (const eachTheme of COLOR_THEMES) {
    const groupName = eachTheme.group || "Classic";
    if (!groups.has(groupName)) {
      const grid = h("div", { class: "swatch-grid" });
      groups.set(groupName, grid);
      container.append(h("div", { class: "swatch-group-label" }, groupName), grid);
    }
    const dot = h("span", { class: "swatch-dot" });
    const chip = h("span", { class: "swatch-chip" }, dot);
    const button = h("button", {
      type: "button",
      class: "swatch-btn",
      "aria-pressed": "false",
      onclick: () => updatePreferences({ colorTheme: eachTheme.id, customAccent: "" }),
    }, chip, h("span", { class: "swatch-label" }, eachTheme.label));
    entries.push({ theme: eachTheme, button, chip, dot });
    groups.get(groupName).append(button);
  }

  const fileInput = h("input", {
    type: "file",
    accept: ".json,application/json",
    hidden: true,
    onchange: () => {
      const pickedFile = fileInput.files[0];
      fileInput.value = "";
      if (pickedFile) {
        handleCustomThemeUpload(pickedFile);
      }
    },
  });

  const customDot = h("span", { class: "swatch-dot" });
  const customChip = h("span", { class: "swatch-chip" }, customDot);
  const customLabel = h("span", { class: "swatch-label" }, "Custom theme");
  const customBtn = h("button", {
    type: "button",
    class: "swatch-btn",
    "aria-pressed": "false",
    onclick: () => updatePreferences({ colorTheme: "custom", customAccent: "" }),
  }, customChip, customLabel);
  const removeCustomBtn = h("button", {
    type: "button",
    class: "btn btn-sm btn-icon",
    "aria-label": "Remove uploaded theme",
    title: "Remove uploaded theme",
    onclick: () => removeCustomTheme(),
  }, icon("close", 16));
  const customSlot = h("div", { class: "custom-theme-slot", hidden: true }, customBtn, removeCustomBtn);

  const uploadBar = h("div", { class: "theme-upload-bar" },
    h("button", {
      type: "button",
      class: "btn btn-sm",
      onclick: () => fileInput.click(),
    }, icon("upload", 16), "Upload theme (.json)"),
    h("button", {
      type: "button",
      class: "btn btn-sm btn-outline",
      onclick: () => downloadThemeTemplate(),
    }, "Sample JSON"),
    fileInput);

  container.append(customSlot, uploadBar);

  syncers.push((prefs) => {
    const mode = resolveThemeMode(prefs.themeMode);
    for (const eachEntry of entries) {
      const colors = getThemeColors(eachEntry.theme, mode);
      eachEntry.chip.style.background = colors.background;
      eachEntry.dot.style.background = colors.accent;
      eachEntry.button.setAttribute("aria-pressed", String(prefs.colorTheme === eachEntry.theme.id && !prefs.customAccent));
    }

    if (prefs.customTheme) {
      let activeColors = prefs.customTheme.dark;
      if (mode === "light") {
        activeColors = prefs.customTheme.light;
      }
      customSlot.hidden = false;
      customLabel.textContent = prefs.customTheme.name;
      customChip.style.background = activeColors.canvas;
      customDot.style.background = activeColors.accent;
      customBtn.setAttribute("aria-pressed", String(prefs.colorTheme === "custom" && !prefs.customAccent));
    } else {
      customSlot.hidden = true;
    }
  });
  return container;
}

/**
 * Build the custom accent color picker with its hex readout and a reset button.
 *
 * Parameters:
 *     Mandatory:
 *         - syncers (Array): Collects the callback that shows the current accent.
 * Returns:
 *     HTMLElement: The picker row.
 */
function buildAccentPicker(syncers) {
  const colorInput = h("input", {
    type: "color",
    class: "accent-color-input",
    "aria-label": "Custom accent color",
    oninput: () => updatePreferences({ customAccent: colorInput.value }),
  });
  const hexReadout = h("code", { class: "accent-hex" });
  const resetButton = h("button", {
    type: "button",
    class: "btn btn-sm",
    onclick: () => updatePreferences({ customAccent: "" }),
  }, "Use theme accent");

  syncers.push((prefs) => {
    let hex = prefs.customAccent;
    if (!hex) {
      hex = getThemeColors(resolveThemeEntry(prefs), resolveThemeMode(prefs.themeMode)).accent;
    }
    if (document.activeElement !== colorInput) {
      colorInput.value = hex;
    }
    hexReadout.textContent = hex;
    resetButton.disabled = !prefs.customAccent;
  });

  return h("div", { class: "accent-picker-row" }, colorInput, hexReadout, resetButton);
}
