export const APP_THEMES = ["dark", "light", "blue", "darcula", "one-dark-vivid"] as const;

export type AppTheme = (typeof APP_THEMES)[number];
export type ThemeSetting = AppTheme | "system";

export const THEME_OPTIONS: ReadonlyArray<{ label: string; value: ThemeSetting }> = [
  { label: "Dark", value: "dark" },
  { label: "Light", value: "light" },
  { label: "Blue", value: "blue" },
  { label: "Darcula", value: "darcula" },
  { label: "One Dark Vivid", value: "one-dark-vivid" },
  { label: "System", value: "system" },
];

export const THEME_CLASS_NAMES: readonly string[] = APP_THEMES.map((t) => `theme-${t}`);

export function isAppTheme(value: unknown): value is AppTheme {
  return typeof value === "string" && (APP_THEMES as readonly string[]).includes(value);
}

export function isDarkTheme(theme: AppTheme): boolean {
  return theme !== "light";
}

/** Resolve a stored setting to a concrete theme; unknown values (e.g. from a newer build) fall back to dark. */
export function resolveThemeSetting(setting: unknown, prefersDark: boolean): AppTheme {
  if (setting === "system") return prefersDark ? "dark" : "light";
  return isAppTheme(setting) ? setting : "dark";
}

export function prefersDarkScheme(): boolean {
  return typeof window === "undefined" || !window.matchMedia
    ? true
    : window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * Literal hex mirrors of the globals.css scale steps, for consumers that paint
 * to <canvas>/SVG and cannot resolve CSS var()s (Glide grid, React Flow).
 * Keep in sync with the matching `.theme-*` block in src/styles/globals.css.
 */
export interface CanvasTokens {
  neutral1: string;
  neutral2: string;
  neutral3: string;
  neutral4: string;
  neutral6: string;
  neutral7: string;
  neutral9: string;
  neutral11: string;
  neutral12: string;
  accent9: string;
  accent11: string;
  success9: string;
  success11: string;
  warning9: string;
  danger11: string;
}

export const CANVAS_TOKENS: Record<AppTheme, CanvasTokens> = {
  dark: {
    neutral1: "#111113", neutral2: "#18191b", neutral3: "#212225", neutral4: "#272a2d",
    neutral6: "#363a3f", neutral7: "#43484e", neutral9: "#696e77", neutral11: "#b0b4ba", neutral12: "#edeef0",
    accent9: "#00a2c7", accent11: "#4ccce6",
    success9: "#46a758", success11: "#63c174", warning9: "#ffb224", danger11: "#ff6369",
  },
  light: {
    neutral1: "#fcfcfd", neutral2: "#f9f9fb", neutral3: "#eff0f3", neutral4: "#e7e8ec",
    neutral6: "#d8d9e0", neutral7: "#cdced7", neutral9: "#8b8d98", neutral11: "#60646c", neutral12: "#1c2024",
    accent9: "#00a2c7", accent11: "#107d98",
    success9: "#46a758", success11: "#2a7e3b", warning9: "#ffb224", danger11: "#c62a2f",
  },
  blue: {
    neutral1: "#0b1020", neutral2: "#0f1526", neutral3: "#161d2e", neutral4: "#1b2336",
    neutral6: "#232c40", neutral7: "#2c3650", neutral9: "#5b6580", neutral11: "#9aa3bd", neutral12: "#e6e9f2",
    accent9: "#3b82f6", accent11: "#93b8fc",
    success9: "#46a758", success11: "#63c174", warning9: "#ffb224", danger11: "#ff6369",
  },
  darcula: {
    neutral1: "#2b2b2b", neutral2: "#313335", neutral3: "#3c3f41", neutral4: "#45494a",
    neutral6: "#515151", neutral7: "#5e6060", neutral9: "#787878", neutral11: "#999999", neutral12: "#bbbbbb",
    accent9: "#3592c4", accent11: "#6fb5dc",
    success9: "#629755", success11: "#8db87c", warning9: "#d9a343", danger11: "#e0605d",
  },
  "one-dark-vivid": {
    neutral1: "#21252b", neutral2: "#282c34", neutral3: "#2c313a", neutral4: "#323844",
    neutral6: "#3b4048", neutral7: "#4b5263", neutral9: "#636d83", neutral11: "#9da5b4", neutral12: "#d7dae0",
    accent9: "#568af2", accent11: "#8fb3f7",
    success9: "#89ca78", success11: "#89ca78", warning9: "#e5c07b", danger11: "#ef596f",
  },
};

/** DataGrip-style editor colour scheme: follows the UI theme unless pinned. */
export const EDITOR_COLOR_SCHEMES = ["match", "darcula", "intellij-light", "one-dark-vivid"] as const;
export type EditorColorScheme = (typeof EDITOR_COLOR_SCHEMES)[number];

export const EDITOR_COLOR_SCHEME_OPTIONS: ReadonlyArray<{ label: string; value: EditorColorScheme }> = [
  { label: "Match theme", value: "match" },
  { label: "Darcula", value: "darcula" },
  { label: "IntelliJ Light", value: "intellij-light" },
  { label: "One Dark Vivid", value: "one-dark-vivid" },
];

export function isEditorColorScheme(value: unknown): value is EditorColorScheme {
  return typeof value === "string" && (EDITOR_COLOR_SCHEMES as readonly string[]).includes(value);
}
