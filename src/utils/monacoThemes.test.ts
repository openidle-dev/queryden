import { describe, expect, it } from "vitest";
// Monaco's own base themes and token-theme resolver: the test resolves colours
// exactly the way the editor does, so base-theme rules can't silently win.
import { vs, vs_dark } from "monaco-editor/editor/standalone/common/themes.js";
import { TokenTheme } from "monaco-editor/editor/common/languages/supports/tokenization.js";
import { APP_THEMES } from "../config/themes";
import { MONACO_THEMES, resolveMonacoTheme, withSqlScope } from "./monacoThemes";

const FOREGROUND_MASK = 0b00000000111111111000000000000000;
const FOREGROUND_OFFSET = 15;

type Rule = { token: string; foreground?: string; fontStyle?: string };

function sqlTokenColor(themeKey: (typeof APP_THEMES)[number], token: string): string {
  const { data } = MONACO_THEMES[themeKey];
  const baseRules: Rule[] = (data.base === "vs" ? vs : vs_dark).rules;
  const tokenTheme = TokenTheme.createFromRawTokenTheme([...baseRules, ...data.rules], []);
  const metadata = tokenTheme._match(`${token}.sql`).metadata;
  const colorId = (metadata & FOREGROUND_MASK) >>> FOREGROUND_OFFSET;
  return tokenTheme.getColorMap()[colorId].toString().toUpperCase();
}

function expectedColor(themeKey: (typeof APP_THEMES)[number], token: string): string {
  const rules = MONACO_THEMES[themeKey].data.rules;
  const rule = rules.find((r) => r.token === token);
  if (!rule?.foreground) throw new Error(`${themeKey} has no rule for ${token}`);
  return `#${rule.foreground.toUpperCase()}`;
}

const MONARCH_TOKENS = ["string", "string.quote", "predefined", "operator", "keyword", "type", "number", "comment", "identifier", "function", "variable"];
const RED_OR_MAGENTA = new Set(["#FF0000", "#FF00FF", "#C700C7", "#B5200D"]);

describe("monacoThemes", () => {
  it("maps every app theme to its own registered Monaco theme", () => {
    const names = APP_THEMES.map(resolveMonacoTheme);
    expect(new Set(names).size).toBe(APP_THEMES.length);
    expect(resolveMonacoTheme("darcula")).toBe("queryden-darcula");
    expect(resolveMonacoTheme("one-dark-vivid")).toBe("queryden-one-dark-vivid");
  });

  it("follows the UI theme when the editor scheme is 'match' (DataGrip default)", () => {
    for (const theme of APP_THEMES) {
      expect(resolveMonacoTheme(theme, "match")).toBe(MONACO_THEMES[theme].name);
    }
  });

  it("lets a pinned editor scheme override the UI theme", () => {
    expect(resolveMonacoTheme("light", "darcula")).toBe("queryden-darcula");
    expect(resolveMonacoTheme("blue", "one-dark-vivid")).toBe("queryden-one-dark-vivid");
    expect(resolveMonacoTheme("one-dark-vivid", "intellij-light")).toBe("queryden-light");
  });

  it("ignores unknown or missing scheme values from older/newer settings files", () => {
    expect(resolveMonacoTheme("darcula", "monokai")).toBe("queryden-darcula");
    expect(resolveMonacoTheme("darcula", undefined)).toBe("queryden-darcula");
  });

  it("adds a .sql-scoped twin for every non-default rule", () => {
    const scoped = withSqlScope([{ token: "", foreground: "111111" }, { token: "string", foreground: "222222" }]);
    expect(scoped.map((r) => r.token)).toEqual(["", "string", "string.sql"]);
  });

  for (const themeKey of APP_THEMES) {
    describe(themeKey, () => {
      it.each(MONARCH_TOKENS)("%s.sql uses the theme colour, not Monaco's base SQL colour", (token) => {
        expect(sqlTokenColor(themeKey, token)).toBe(expectedColor(themeKey, token));
      });

      it("never paints strings or builtins red/magenta", () => {
        for (const token of ["string", "predefined", "identifier"]) {
          expect(RED_OR_MAGENTA.has(sqlTokenColor(themeKey, token))).toBe(false);
        }
      });
    });
  }
});
