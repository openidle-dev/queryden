import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APP_THEMES,
  CANVAS_TOKENS,
  THEME_CLASS_NAMES,
  THEME_OPTIONS,
  isDarkTheme,
  resolveThemeSetting,
  type AppTheme,
  type CanvasTokens,
} from "./themes";

const css = readFileSync(new URL("../styles/globals.css", import.meta.url), "utf8");

function cssVarsFor(theme: AppTheme): Map<string, string> {
  const blockStart = css.search(new RegExp(`\\.theme-${theme}\\s*\\{`));
  if (blockStart < 0) throw new Error(`globals.css has no .theme-${theme} block`);
  const body = css.slice(css.indexOf("{", blockStart) + 1, css.indexOf("}", blockStart));
  const vars = new Map<string, string>();
  for (const match of body.matchAll(/--([a-z]+-\d+):\s*(#[0-9a-fA-F]{6})/g)) {
    vars.set(match[1], match[2].toLowerCase());
  }
  return vars;
}

const TOKEN_TO_CSS_VAR: Record<keyof CanvasTokens, string> = {
  neutral1: "neutral-1", neutral2: "neutral-2", neutral3: "neutral-3", neutral4: "neutral-4",
  neutral6: "neutral-6", neutral7: "neutral-7", neutral9: "neutral-9", neutral11: "neutral-11", neutral12: "neutral-12",
  accent9: "accent-9", accent11: "accent-11",
  success9: "success-9", success11: "success-11", warning9: "warning-9", danger11: "danger-11",
};

describe("theme registry", () => {
  it("resolves concrete themes, system preference, and unknown values", () => {
    expect(resolveThemeSetting("darcula", true)).toBe("darcula");
    expect(resolveThemeSetting("one-dark-vivid", false)).toBe("one-dark-vivid");
    expect(resolveThemeSetting("system", true)).toBe("dark");
    expect(resolveThemeSetting("system", false)).toBe("light");
    expect(resolveThemeSetting("solarized", true)).toBe("dark");
    expect(resolveThemeSetting(undefined, true)).toBe("dark");
  });

  it("treats only light as a light theme", () => {
    expect(APP_THEMES.filter((t) => !isDarkTheme(t))).toEqual(["light"]);
  });

  it("offers every theme plus system in settings, with a class name each", () => {
    expect(THEME_OPTIONS.map((o) => o.value)).toEqual([...APP_THEMES, "system"]);
    expect(THEME_CLASS_NAMES).toEqual(APP_THEMES.map((t) => `theme-${t}`));
  });

  it.each(APP_THEMES)("CANVAS_TOKENS.%s mirrors its globals.css block", (theme) => {
    const own = cssVarsFor(theme);
    const fallback = cssVarsFor("dark");
    for (const [token, cssVar] of Object.entries(TOKEN_TO_CSS_VAR) as Array<[keyof CanvasTokens, string]>) {
      expect({ token, value: CANVAS_TOKENS[theme][token] }).toEqual({ token, value: own.get(cssVar) ?? fallback.get(cssVar) });
    }
  });

  it.each(APP_THEMES)("globals.css re-derives body colours for .theme-%s", (theme) => {
    expect(css).toMatch(new RegExp(`\\.theme-${theme} body[,\\s{]`));
  });
});
