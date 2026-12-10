import { languages, resolveSystemLanguage, type LanguageCode } from "@/lib/i18n";

export type Preferences = {
  allowLocalNetwork: boolean;
  keepAwakeWhileRunning: boolean;
};

export type ProxySettings =
  | { mode: "auto" | "direct" }
  | { mode: "manual"; url: string };

export type DesktopSettings = {
  rememberWindowSize: boolean;
  showTrayIcon: boolean;
  minimizeToTrayOnStartup: boolean;
  minimizeToTrayOnClose: boolean;
  disableHardwareAcceleration: boolean;
  proxy: ProxySettings;
};

export type DesktopSnapshot = {
  settings: DesktopSettings;
  trayAvailable: boolean;
  hardwareAccelerationSupported: boolean;
  launchAtStartup: boolean | null;
  graphicsRecovery: boolean;
  disableHardwareAccelerationAtStartup: boolean;
};

export const colorSchemeKey = "qt-hook-color-scheme";
export const colorSchemes = ["neutral", "stone", "zinc", "mauve", "olive", "mist", "taupe"] as const;
export type ColorScheme = (typeof colorSchemes)[number];
export const languageKey = "qt-hook-language";
export const preferenceKey = "qt-hook-preferences";
export const defaultPreferences: Preferences = {
  allowLocalNetwork: true,
  keepAwakeWhileRunning: false,
};
export const defaultDesktop: DesktopSettings = {
  rememberWindowSize: false,
  showTrayIcon: true,
  minimizeToTrayOnStartup: false,
  minimizeToTrayOnClose: true,
  disableHardwareAcceleration: false,
  proxy: { mode: "auto" },
};

export function isColorScheme(value: string | null): value is ColorScheme {
  return !!value && colorSchemes.includes(value as ColorScheme);
}

export function getInitialColorScheme(): ColorScheme {
  try {
    const saved = localStorage.getItem(colorSchemeKey);
    if (isColorScheme(saved)) return saved;
  } catch { /* Use neutral. */ }
  return "neutral";
}

export function getInitialLanguage(): LanguageCode {
  try {
    const saved = localStorage.getItem(languageKey);
    if (languages.some((language) => language.code === saved))
      return saved as LanguageCode;
  } catch {
    /* Use the detected system language. */
  }
  return resolveSystemLanguage();
}

export function getInitialPreferences(): Preferences {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(preferenceKey) ?? "null",
    );
    if (typeof stored === "object" && stored !== null) {
      const value = stored as Partial<Preferences>;
      return {
        allowLocalNetwork: value.allowLocalNetwork !== false,
        keepAwakeWhileRunning: value.keepAwakeWhileRunning === true,
      };
    }
  } catch {
    /* Use defaults when settings are absent or malformed. */
  }
  return defaultPreferences;
}
