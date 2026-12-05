// Minimal types for modules only the Vitest suite imports (no @types/node, and
// Monaco does not ship declarations for its internal ESM paths).

declare module "monaco-editor/editor/standalone/common/themes.js" {
  type BaseRule = { token: string; foreground?: string; fontStyle?: string };
  export const vs: { rules: BaseRule[] };
  export const vs_dark: { rules: BaseRule[] };
}

declare module "monaco-editor/editor/common/languages/supports/tokenization.js" {
  export class TokenTheme {
    static createFromRawTokenTheme(
      rules: Array<{ token: string; foreground?: string; background?: string; fontStyle?: string }>,
      customTokenColors: string[],
    ): TokenTheme;
    _match(token: string): { metadata: number };
    getColorMap(): Array<{ toString(): string }>;
  }
}

declare module "node:fs" {
  export function readFileSync(path: URL, encoding: "utf8"): string;
}
