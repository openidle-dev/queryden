// Monaco renders its own canvas/DOM and ignores the app's CSS variables, so
// every app theme maps to a dedicated Monaco theme. Chrome colours mirror the
// app tokens in globals.css. Syntax colours follow the DataGrip schemes:
// Darcula (dark, blue, darcula), IntelliJ Light (light) and One Dark Vivid.
// Token names come from `components/editor/sqlLanguage.ts` (`*.sql`).

import { isEditorColorScheme, type AppTheme, type EditorColorScheme } from "../config/themes";

type Monaco = typeof import("monaco-editor");
type TokenRule = import("monaco-editor").editor.ITokenThemeRule;
type ThemeData = import("monaco-editor").editor.IStandaloneThemeData;

export const QUERYDEN_DARK_THEME = "queryden-dark";
export const QUERYDEN_LIGHT_THEME = "queryden-light";
export const QUERYDEN_BLUE_THEME = "queryden-blue";
export const QUERYDEN_DARCULA_THEME = "queryden-darcula";
export const QUERYDEN_ONE_DARK_VIVID_THEME = "queryden-one-dark-vivid";

/**
 * The SQL tokenizer suffixes every token with `.sql`, and Monaco's base vs /
 * vs-dark themes ship `string.sql: FF0000`, `predefined.sql: FF00FF` and
 * `operator.sql: 778899`. Monaco picks the deepest matching rule, so a bare
 * `string` rule loses to the inherited `string.sql` and every literal renders
 * red. Emitting a `.sql`-scoped twin of each rule makes ours win.
 */
export function withSqlScope(rules: TokenRule[]): TokenRule[] {
  return rules.flatMap((rule) => (rule.token === "" ? [rule] : [rule, { ...rule, token: `${rule.token}.sql` }]));
}

export const DARCULA_RULES: TokenRule[] = [
  { token: "", foreground: "A9B7C6" },
  { token: "keyword", foreground: "CC7832" },
  { token: "type", foreground: "CC7832" },
  { token: "predefined", foreground: "FFC66D" },
  { token: "identifier", foreground: "9876AA" },
  { token: "identifier.quote", foreground: "9876AA" },
  { token: "table", foreground: "4FC1C4" },
  { token: "schema", foreground: "6FA3A5" },
  { token: "alias", foreground: "9876AA", fontStyle: "italic" },
  { token: "function", foreground: "FFC66D" },
  { token: "string", foreground: "6A8759" },
  { token: "string.quote", foreground: "6A8759" },
  { token: "string.escape", foreground: "CC7832" },
  { token: "number", foreground: "6897BB" },
  { token: "comment", foreground: "808080", fontStyle: "italic" },
  { token: "variable", foreground: "B389C5", fontStyle: "italic" },
  { token: "operator", foreground: "A9B7C6" },
  { token: "delimiter", foreground: "CC7832" },
  { token: "delimiter.dot", foreground: "A9B7C6" },
  { token: "delimiter.parenthesis", foreground: "A9B7C6" },
  { token: "delimiter.square", foreground: "A9B7C6" },
];

export const INTELLIJ_LIGHT_RULES: TokenRule[] = [
  { token: "", foreground: "080808" },
  { token: "keyword", foreground: "0033B3" },
  { token: "type", foreground: "0033B3" },
  { token: "predefined", foreground: "00627A" },
  { token: "identifier", foreground: "871094" },
  { token: "identifier.quote", foreground: "871094" },
  { token: "table", foreground: "00807F" },
  { token: "schema", foreground: "3F7F7E" },
  { token: "alias", foreground: "871094", fontStyle: "italic" },
  { token: "function", foreground: "00627A" },
  { token: "string", foreground: "067D17" },
  { token: "string.quote", foreground: "067D17" },
  { token: "string.escape", foreground: "0037A6" },
  { token: "number", foreground: "1750EB" },
  { token: "comment", foreground: "8C8C8C", fontStyle: "italic" },
  { token: "variable", foreground: "6B2FBA", fontStyle: "italic" },
  { token: "operator", foreground: "080808" },
  { token: "delimiter", foreground: "080808" },
  { token: "delimiter.dot", foreground: "080808" },
  { token: "delimiter.parenthesis", foreground: "080808" },
  { token: "delimiter.square", foreground: "080808" },
];

// One Dark Vivid (JetBrains One Dark plugin, vivid variant). The plugin paints
// SQL columns with its instance-field red (#EF596F), but our grammar tags every
// unresolved word as `identifier`, so that would flood the editor with red.
// Columns stay foreground and red is not used for any token.
export const ONE_DARK_VIVID_RULES: TokenRule[] = [
  { token: "", foreground: "ABB2BF" },
  { token: "keyword", foreground: "D55FDE" },
  { token: "type", foreground: "E5C07B" },
  { token: "predefined", foreground: "61AFEF" },
  { token: "identifier", foreground: "ABB2BF" },
  { token: "identifier.quote", foreground: "ABB2BF" },
  { token: "table", foreground: "E5C07B" },
  { token: "schema", foreground: "2BBAC5" },
  { token: "alias", foreground: "E5C07B", fontStyle: "italic" },
  { token: "function", foreground: "61AFEF" },
  { token: "string", foreground: "89CA78" },
  { token: "string.quote", foreground: "89CA78" },
  { token: "string.escape", foreground: "2BBAC5" },
  { token: "number", foreground: "D19A66" },
  { token: "comment", foreground: "7F848E", fontStyle: "italic" },
  { token: "variable", foreground: "D19A66", fontStyle: "italic" },
  { token: "operator", foreground: "2BBAC5" },
  { token: "delimiter", foreground: "ABB2BF" },
  { token: "delimiter.dot", foreground: "ABB2BF" },
  { token: "delimiter.parenthesis", foreground: "ABB2BF" },
  { token: "delimiter.square", foreground: "ABB2BF" },
];

export const MONACO_THEMES: Record<AppTheme, { name: string; data: ThemeData }> = {
  dark: {
    name: QUERYDEN_DARK_THEME,
    data: {
      base: "vs-dark",
      inherit: true,
      rules: withSqlScope(DARCULA_RULES),
      colors: { "editor.foreground": "#A9B7C6" },
    },
  },
  light: {
    name: QUERYDEN_LIGHT_THEME,
    data: {
      base: "vs",
      inherit: true,
      rules: withSqlScope(INTELLIJ_LIGHT_RULES),
      colors: { "editor.foreground": "#080808" },
    },
  },
  blue: {
    name: QUERYDEN_BLUE_THEME,
    data: {
      base: "vs-dark",
      inherit: true,
      rules: withSqlScope(DARCULA_RULES),
      colors: {
        "editor.background": "#0b1020",
        "editor.foreground": "#e6e9f2",
        "editorLineNumber.foreground": "#5b6580",
        "editorLineNumber.activeForeground": "#9aa3bd",
        "editor.lineHighlightBackground": "#0f1526",
        "editor.selectionBackground": "#1a4090",
        "editor.inactiveSelectionBackground": "#15357a",
        "editorCursor.foreground": "#60a5fa",
        "editorGutter.background": "#0b1020",
        "editorIndentGuide.background1": "#1b2336",
        "editorIndentGuide.activeBackground1": "#2c3650",
        "editorWidget.background": "#0f1526",
        "editorWidget.border": "#232c40",
        "editorSuggestWidget.background": "#0f1526",
        "editorSuggestWidget.border": "#232c40",
        "editorSuggestWidget.selectedBackground": "#1b2336",
        "editorHoverWidget.background": "#0f1526",
        "editorHoverWidget.border": "#232c40",
        "input.background": "#0f1526",
        "dropdown.background": "#0f1526",
        "minimap.background": "#0b1020",
        "scrollbarSlider.background": "#2c365080",
        "scrollbarSlider.hoverBackground": "#3a4768aa",
      },
    },
  },
  darcula: {
    name: QUERYDEN_DARCULA_THEME,
    data: {
      base: "vs-dark",
      inherit: true,
      rules: withSqlScope(DARCULA_RULES),
      colors: {
        "editor.background": "#2b2b2b",
        "editor.foreground": "#a9b7c6",
        "editorLineNumber.foreground": "#606366",
        "editorLineNumber.activeForeground": "#a4a3a3",
        "editor.lineHighlightBackground": "#323232",
        "editor.selectionBackground": "#214283",
        "editor.inactiveSelectionBackground": "#21428399",
        "editor.findMatchHighlightBackground": "#32593d",
        "editorBracketMatch.background": "#3b514d",
        "editorBracketMatch.border": "#3b514d",
        "editorCursor.foreground": "#bbbbbb",
        "editorGutter.background": "#313335",
        "editorIndentGuide.background1": "#393939",
        "editorIndentGuide.activeBackground1": "#505050",
        "editorWidget.background": "#3c3f41",
        "editorWidget.border": "#515151",
        "editorSuggestWidget.background": "#3c3f41",
        "editorSuggestWidget.border": "#515151",
        "editorSuggestWidget.selectedBackground": "#113a5c",
        "editorHoverWidget.background": "#3c3f41",
        "editorHoverWidget.border": "#515151",
        "input.background": "#45494a",
        "dropdown.background": "#3c3f41",
        "minimap.background": "#2b2b2b",
        "scrollbarSlider.background": "#5e606080",
        "scrollbarSlider.hoverBackground": "#6e6e6eaa",
      },
    },
  },
  "one-dark-vivid": {
    name: QUERYDEN_ONE_DARK_VIVID_THEME,
    data: {
      base: "vs-dark",
      inherit: true,
      rules: withSqlScope(ONE_DARK_VIVID_RULES),
      colors: {
        "editor.background": "#282c34",
        "editor.foreground": "#abb2bf",
        "editorLineNumber.foreground": "#495162",
        "editorLineNumber.activeForeground": "#737984",
        "editor.lineHighlightBackground": "#2c313c",
        "editor.selectionBackground": "#404859",
        "editor.inactiveSelectionBackground": "#3a3f4b",
        "editor.findMatchHighlightBackground": "#42557b",
        "editorBracketMatch.background": "#515a6b66",
        "editorBracketMatch.border": "#515a6b",
        "editorCursor.foreground": "#528bff",
        "editorGutter.background": "#282c34",
        "editorIndentGuide.background1": "#3b4048",
        "editorIndentGuide.activeBackground1": "#606368",
        "editorWidget.background": "#21252b",
        "editorWidget.border": "#333841",
        "editorSuggestWidget.background": "#21252b",
        "editorSuggestWidget.border": "#333841",
        "editorSuggestWidget.selectedBackground": "#323844",
        "editorHoverWidget.background": "#21252b",
        "editorHoverWidget.border": "#333841",
        "input.background": "#1d1f23",
        "dropdown.background": "#21252b",
        "minimap.background": "#282c34",
        "scrollbarSlider.background": "#4e566680",
        "scrollbarSlider.hoverBackground": "#5a637580",
      },
    },
  },
};

let themesDefined = false;

/** Register QueryDen's custom Monaco themes. Safe to call on every editor mount. */
export function defineMonacoThemes(monaco: Monaco): void {
  if (themesDefined) return;
  for (const { name, data } of Object.values(MONACO_THEMES)) {
    monaco.editor.defineTheme(name, data);
  }
  themesDefined = true;
}

const PINNED_SCHEME_THEME: Record<Exclude<EditorColorScheme, "match">, AppTheme> = {
  darcula: "darcula",
  "intellij-light": "light",
  "one-dark-vivid": "one-dark-vivid",
};

/** Monaco theme for the resolved app theme, unless the editor colour scheme is pinned (DataGrip's Editor > Color Scheme). */
export function resolveMonacoTheme(theme: AppTheme, scheme: unknown = "match"): string {
  const effective = isEditorColorScheme(scheme) && scheme !== "match" ? PINNED_SCHEME_THEME[scheme] : theme;
  return (MONACO_THEMES[effective] ?? MONACO_THEMES.dark).name;
}
