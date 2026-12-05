import { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { useSettings } from "../store/settingsStore";
import {
  type AppTheme,
  THEME_CLASS_NAMES,
  isDarkTheme,
  prefersDarkScheme,
  resolveThemeSetting,
} from "../config/themes";
import { resolveMonacoTheme } from "../utils/monacoThemes";

interface ThemeContextType {
  theme: AppTheme;
  toggleTheme: () => void;
  setTheme: (theme: AppTheme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function applyThemeClass(theme: AppTheme): void {
  const root = document.documentElement;
  root.classList.remove(...THEME_CLASS_NAMES);
  root.classList.add(`theme-${theme}`);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const settings = useSettings();
  const [theme, setThemeState] = useState<AppTheme>(() => resolveThemeSetting(settings.theme, prefersDarkScheme()));

  useEffect(() => {
    setThemeState(resolveThemeSetting(settings.theme, prefersDarkScheme()));
  }, [settings.theme]);

  useEffect(() => {
    applyThemeClass(theme);
  }, [theme]);

  useEffect(() => {
    if (settings.theme !== "system") return;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => setThemeState(resolveThemeSetting("system", mediaQuery.matches));
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [settings.theme]);

  const setTheme = (newTheme: AppTheme) => {
    setThemeState(newTheme);
    settings.setSetting("theme", newTheme);
  };
  const toggleTheme = () => setTheme(isDarkTheme(theme) ? "light" : "dark");

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}

/** Monaco theme name for the active UI theme and the editor colour scheme setting. */
export function useMonacoTheme(): string {
  const { theme } = useTheme();
  const scheme = useSettings((s) => s.editorColorScheme);
  return resolveMonacoTheme(theme, scheme);
}
