import {
  useEffect,
  useLayoutEffect,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import {
  Maximize2,
  Minus,
  Moon,
  Monitor,
  Settings,
  Sun,
  X,
  CircleHelp,
  LoaderCircle,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QTHook_Icon } from "@/components/icons";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Sidebar,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  languages,
  resolveSystemLanguage,
  translations,
  getSettingsMessages,
  type LanguageCode,
} from "@/lib/i18n";
import "./App.css";

type ThemePreference = "system" | "light" | "dark";
type ThemeMode = Exclude<ThemePreference, "system">;
type Preferences = {
  allowLocalNetwork: boolean;
  keepAwakeWhileRunning: boolean;
};
type ProxySettings =
  | { mode: "auto" | "direct" }
  | { mode: "manual"; url: string };
type DesktopSettings = {
  rememberWindowSize: boolean;
  showTrayIcon: boolean;
  minimizeToTrayOnStartup: boolean;
  minimizeToTrayOnClose: boolean;
  disableHardwareAcceleration: boolean;
  proxy: ProxySettings;
};
type DesktopSnapshot = {
  settings: DesktopSettings;
  trayAvailable: boolean;
  hardwareAccelerationSupported: boolean;
  launchAtStartup: boolean | null;
  graphicsRecovery: boolean;
  disableHardwareAccelerationAtStartup: boolean;
};
type ConnectionResult =
  | { status: "idle" }
  | { status: "testing" }
  | { status: "success"; latency: number }
  | { status: "error"; error: unknown };
const themeKey = "qt-hook-theme";
const languageKey = "qt-hook-language";
const preferenceKey = "qt-hook-preferences";
const defaultPreferences: Preferences = {
  allowLocalNetwork: true,
  keepAwakeWhileRunning: false,
};
const defaultDesktop: DesktopSettings = {
  rememberWindowSize: false,
  showTrayIcon: true,
  minimizeToTrayOnStartup: false,
  minimizeToTrayOnClose: true,
  disableHardwareAcceleration: false,
  proxy: { mode: "auto" },
};

function isThemePreference(value: string | null): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

function getInitialTheme(): ThemePreference {
  try {
    const saved = localStorage.getItem(themeKey);
    if (isThemePreference(saved)) return saved;
  } catch {
    /* Use the system default. */
  }
  return "system";
}

function getInitialLanguage(): LanguageCode {
  try {
    const saved = localStorage.getItem(languageKey);
    if (languages.some((language) => language.code === saved))
      return saved as LanguageCode;
  } catch {
    /* Use the detected system language. */
  }
  return resolveSystemLanguage();
}

function getInitialPreferences(): Preferences {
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

function saveTrayLanguage(language: LanguageCode) {
  void invoke("save_tray_language", { language }).catch((error: unknown) => {
    console.error("Could not save the tray language", error);
  });
}

function startWindowDrag(event: MouseEvent<HTMLElement>) {
  if (
    !isTauri() ||
    event.button !== 0 ||
    !(event.target instanceof Element) ||
    event.target.closest("button, a, input, select, textarea, [role='button']")
  ) return;

  void getCurrentWindow().startDragging().catch((error: unknown) => {
    console.error("Could not drag the window", error);
  });
}

function AppSidebar({ t }: { t: (typeof translations)[LanguageCode] }) {
  const { setOpenMobile } = useSidebar();
  return (
    <Sidebar>
      <SidebarHeader
        className={isTauri() ? "titlebar-drag px-4 py-4" : "px-4 py-4"}
        onMouseDown={startWindowDrag}
      >
        <div className="flex h-10 items-center gap-3">
          <QTHook_Icon className="h-8 w-11 shrink-0 text-sidebar-foreground" />
          <span className="text-base font-semibold tracking-tight">
            QT-Hook
          </span>
        </div>
      </SidebarHeader>
      <div className="flex-1" />
      <SidebarSeparator className="mx-3 data-horizontal:w-auto" />
      <SidebarFooter className="px-3 py-3">
        <nav aria-label={t.preferences}>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton type="button" className="h-9 gap-3" isActive aria-current="page" onClick={() => setOpenMobile(false)}>
                <Settings aria-hidden="true" />
                <span>{t.settings}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </nav>
      </SidebarFooter>
    </Sidebar>
  );
}

function ThemeSettings({
  preference,
  onChange,
  t,
}: {
  preference: ThemePreference;
  onChange: (theme: ThemePreference) => void;
  t: (typeof translations)[LanguageCode];
}) {
  return (
    <div className="flex min-h-15 items-center justify-between gap-4 px-4 py-2">
      <h3 className="text-sm font-medium">{t.theme}</h3>
      <ToggleGroup
        aria-label={t.theme}
        size="sm"
        variant="outline"
        spacing={0}
        className="w-fit"
        value={[preference]}
        deselectable={false}
        onValueChange={([value]) => {
          if (value === "system" || value === "light" || value === "dark")
            onChange(value);
        }}
      >
        <ToggleGroupItem value="system" aria-label={t.system} title={t.system}>
          <Monitor aria-hidden="true" />
          <span className="sr-only">{t.system}</span>
        </ToggleGroupItem>
        <ToggleGroupItem value="light" aria-label={t.light} title={t.light}>
          <Sun aria-hidden="true" />
          <span className="sr-only">{t.light}</span>
        </ToggleGroupItem>
        <ToggleGroupItem value="dark" aria-label={t.dark} title={t.dark}>
          <Moon aria-hidden="true" />
          <span className="sr-only">{t.dark}</span>
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

function SettingRow({
  label,
  checked,
  onCheckedChange,
  disabled = false,
  hint,
  status,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
  disabled?: boolean;
  hint?: string;
  status?: string;
}) {
  return (
    <div className="flex min-h-[50px] items-center justify-between gap-4 border-b px-4 last:border-b-0">
      <label className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm">
        <span>{label}</span>
        {hint && (
          <span
            className="group relative inline-flex items-center"
            title={hint}
          >
            <CircleHelp
              className="size-3.5 text-muted-foreground"
              aria-label={hint}
            />
            <span className="pointer-events-none absolute left-5 top-1/2 z-10 hidden w-64 -translate-y-1/2 rounded-lg border bg-popover p-2 text-xs text-popover-foreground shadow-md group-hover:block">
              {hint}
            </span>
          </span>
        )}
      </label>
      <div className="ml-auto flex items-center gap-2">
        {status && (
          <span role="status" className="text-right text-xs text-muted-foreground">{status}</span>
        )}
        <Switch
          checked={checked}
          onCheckedChange={onCheckedChange}
          aria-label={label}
          className="shrink-0"
          disabled={disabled}
        />
      </div>
      {disabled && <span className="sr-only">{hint}</span>}
    </div>
  );
}

function SettingsSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border bg-card px-4 pt-3 sm:px-5">
      <h2 className="flex min-h-10 items-center border-b pb-2 text-sm font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function LanguageSettings({
  language,
  onChange,
  t,
}: {
  language: LanguageCode;
  onChange: (language: LanguageCode) => void;
  t: (typeof translations)[LanguageCode];
}) {
  return (
    <div className="flex min-h-15 items-center justify-between gap-4 border-b px-4 py-2">
      <h3 id="interface-language" className="text-sm font-medium">
        {t.language}
      </h3>
      <Select
        items={languages.map((option) => ({
          value: option.code,
          label: `${option.flag} ${option.name}`,
        }))}
        value={language}
        onValueChange={(value) => {
          if (languages.some((option) => option.code === value))
            onChange(value as LanguageCode);
        }}
      >
        <SelectTrigger
          aria-labelledby="interface-language"
          className="w-2/3 min-w-0 max-w-66"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {languages.map((option) => (
              <SelectItem
                key={option.code}
                value={option.code}
                label={`${option.flag} ${option.name}`}
              >
                <span aria-hidden="true">{option.flag}</span>
                {option.name}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

function WindowControls({ t }: { t: (typeof translations)[LanguageCode] }) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const current = getCurrentWindow();
    let disposed = false;
    const syncMaximized = () => {
      if (disposed) return;
      void current.isMaximized().then((value) => {
        if (!disposed) setMaximized(value);
      }).catch((error: unknown) => {
        if (!disposed) console.error("Could not read window state", error);
      });
    };
    const subscriptions = [
      current.onResized(syncMaximized),
      current.onScaleChanged(syncMaximized),
    ].map((subscription) => subscription.catch((error: unknown) => {
      if (!disposed) console.error("Could not subscribe to window events", error);
    }));
    syncMaximized();
    return () => {
      disposed = true;
      // StrictMode can clean up before Tauri returns the unlisten callbacks.
      for (const subscription of subscriptions) {
        void subscription.then((unlisten) => unlisten?.()).catch((error: unknown) => {
          console.error("Could not remove a window event listener", error);
        });
      }
    };
  }, []);
  if (!isTauri()) return null;
  const current = getCurrentWindow();
  return (
    <div className="no-drag flex shrink-0 items-center gap-1 px-2" dir="ltr">
      <button
        type="button"
        aria-label={t.minimize}
        title={t.minimize}
        className="window-control"
        onClick={() => void current.minimize()}
      >
        <Minus aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={maximized ? t.restore : t.maximize}
        title={maximized ? t.restore : t.maximize}
        className="window-control"
        onClick={() => {
          void current
            .toggleMaximize()
            .then(() => current.isMaximized())
            .then(setMaximized);
        }}
      >
        {maximized ? (
          <span className="window-restore-icon" aria-hidden="true" />
        ) : (
          <Maximize2 aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        aria-label={t.close}
        title={t.close}
        className="window-control window-control-close"
        onClick={() => void current.close()}
      >
        <X aria-hidden="true" />
      </button>
    </div>
  );
}

function App() {
  const [themePreference, setThemePreference] =
    useState<ThemePreference>(getInitialTheme);
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [language, setLanguage] = useState<LanguageCode>(getInitialLanguage);
  const [preferences, setPreferences] = useState<Preferences>(
    getInitialPreferences,
  );
  const [connection, setConnection] = useState<ConnectionResult>({ status: "idle" });
  const [proxyDraft, setProxyDraft] = useState<ProxySettings>();
  const [invalidProxy, setInvalidProxy] = useState(false);
  const [desktop, setDesktop] = useState<DesktopSnapshot>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const native = isTauri();
  const t = translations[language];
  const messages = getSettingsMessages(language);
  const activeTheme: ThemeMode =
    themePreference === "system"
      ? systemDark
        ? "dark"
        : "light"
      : themePreference;

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncTheme = () => setSystemDark(media.matches);
    media.addEventListener("change", syncTheme);
    return () => media.removeEventListener("change", syncTheme);
  }, []);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", activeTheme === "dark");
  }, [activeTheme]);
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = "ltr";
  }, [language]);
  useEffect(() => {
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(preferences));
    } catch {
      /* Window-scoped settings remain active. */
    }
  }, [preferences]);
  useEffect(() => {
    if (!native) return;
    try {
      const savedLanguage = localStorage.getItem(languageKey);
      if (languages.some((option) => option.code === savedLanguage)) {
        saveTrayLanguage(savedLanguage as LanguageCode);
      }
    } catch {
      /* The tray keeps its last saved language when storage is unavailable. */
    }
    let active = true;
    void invoke<DesktopSnapshot>("desktop_settings")
      .then((snapshot) => {
        if (active) setDesktop(snapshot);
      })
      .catch(() => {
        if (active) setSaveError(true);
      });
    return () => {
      active = false;
    };
  }, [native]);

  function patchPreferences(patch: Partial<Preferences>) {
    setPreferences((current) => ({ ...current, ...patch }));
  }
  function changeTheme(nextTheme: ThemePreference) {
    setThemePreference(nextTheme);
    try {
      localStorage.setItem(themeKey, nextTheme);
    } catch {
      /* Session-only preference. */
    }
  }
  function changeLanguage(nextLanguage: LanguageCode) {
    setLanguage(nextLanguage);
    if (native) saveTrayLanguage(nextLanguage);
    try {
      localStorage.setItem(languageKey, nextLanguage);
    } catch {
      /* Session-only preference. */
    }
  }
  async function updateDesktop(update: Partial<DesktopSettings>) {
    if (!desktop || saving) return false;
    const settings = { ...desktop.settings, ...update };
    setSaving(true);
    setSaveError(false);
    try {
      const saved = await invoke<DesktopSettings>("save_desktop_settings", { settings });
      setDesktop({ ...desktop, settings: saved });
      return true;
    } catch (error) {
      if (error === "invalidProxy" && update.proxy) setInvalidProxy(true);
      else setSaveError(true);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function toggleAutostart(enabled: boolean) {
    if (!desktop || saving) return;
    setSaving(true);
    setSaveError(false);
    try {
      const actual = await invoke<boolean>("set_launch_at_startup", { enabled });
      setDesktop({ ...desktop, launchAtStartup: actual });
      if (actual !== enabled) setSaveError(true);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  function changeProxyDraft(draft: ProxySettings) {
    setProxyDraft(draft);
    setInvalidProxy(false);
    setConnection({ status: "idle" });
  }

  async function saveProxy() {
    if (proxyChanged && !testing && await updateDesktop({ proxy })) {
      setProxyDraft(undefined);
    }
  }

  async function testConnection() {
    setConnection({ status: "testing" });
    try {
      const latency = await invoke<number>("test_connection", {
        allowLocalNetwork: preferences.allowLocalNetwork,
        keepAwake: preferences.keepAwakeWhileRunning,
      });
      setConnection({ status: "success", latency });
    } catch (error) {
      setConnection({ status: "error", error });
    }
  }

  const desktopValues = desktop?.settings ?? defaultDesktop;
  const desktopDisabled = !desktop || saving;
  const trayDisabled = desktopDisabled || !desktop?.trayAvailable;
  const trayBehaviorDisabled = trayDisabled || !desktopValues.showTrayIcon;
  const testing = connection.status === "testing";
  const savedProxy = desktopValues.proxy;
  const proxy = proxyDraft ?? savedProxy;
  const proxyChanged = proxy.mode !== savedProxy.mode || (
    proxy.mode === "manual" && savedProxy.mode === "manual" &&
    proxy.url.trim() !== savedProxy.url
  );
  const proxyOptions: { value: ProxySettings["mode"]; label: string }[] = [
    { value: "auto", label: messages.proxyAuto },
    { value: "direct", label: messages.proxyDirect },
    { value: "manual", label: messages.proxyManual },
  ];

  return (
    <SidebarProvider
      style={{ "--sidebar-width": "13rem" } as CSSProperties}
      className="h-full min-h-0"
    >
      <AppSidebar t={t} />
      <SidebarInset className="min-h-0 min-w-0 overflow-hidden">
        <header
          className="app-titlebar flex h-12 shrink-0 items-center gap-2 border-b px-3"
          onMouseDown={startWindowDrag}
          onDoubleClick={(event) => {
            if (
              !native ||
              !(event.target instanceof Element) ||
              event.target.closest("button")
            )
              return;
            void getCurrentWindow().toggleMaximize();
          }}
        >
          <SidebarTrigger aria-label={t.toggleSidebar} />
          <h1 className="titlebar-drag flex-1 truncate text-sm font-medium">
            {t.settings}
          </h1>
          <WindowControls t={t} />
        </header>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 py-4 sm:px-4 sm:py-5">
            {saveError && (
              <p role="alert" className="text-sm text-destructive">
                {messages.settingsError}
              </p>
            )}
            <SettingsSection title={t.appearance}>
              <LanguageSettings
                language={language}
                onChange={changeLanguage}
                t={t}
              />
              <ThemeSettings
                preference={themePreference}
                onChange={changeTheme}
                t={t}
              />
            </SettingsSection>
            <SettingsSection title={t.startupTray}>
              <SettingRow
                label={t.rememberWindowSize}
                checked={desktopValues.rememberWindowSize}
                disabled={desktopDisabled}
                onCheckedChange={(value) => void updateDesktop({ rememberWindowSize: value })}
              />
              <SettingRow
                label={t.launchAtStartup}
                checked={desktop?.launchAtStartup ?? false}
                disabled={desktopDisabled || desktop?.launchAtStartup === null}
                hint={desktop?.launchAtStartup === null ? messages.autostartUnavailable : undefined}
                onCheckedChange={(value) => void toggleAutostart(value)}
              />
              <SettingRow
                label={t.showTrayIcon}
                checked={
                  !!desktop?.trayAvailable && desktopValues.showTrayIcon
                }
                disabled={trayDisabled}
                onCheckedChange={(value) =>
                  void updateDesktop({ showTrayIcon: value })
                }
              />
              <SettingRow
                label={t.minimizeToTrayOnStartup}
                checked={desktopValues.minimizeToTrayOnStartup}
                disabled={trayBehaviorDisabled}
                onCheckedChange={(value) =>
                  void updateDesktop({ minimizeToTrayOnStartup: value })
                }
                hint={t.trayFeatureNote}
              />
              <SettingRow
                label={t.minimizeToTrayOnClose}
                checked={desktopValues.minimizeToTrayOnClose}
                disabled={trayBehaviorDisabled}
                onCheckedChange={(value) =>
                  void updateDesktop({ minimizeToTrayOnClose: value })
                }
                hint={t.trayFeatureNote}
              />
            </SettingsSection>
            <SettingsSection title={t.network}>
              <div className="flex min-h-13 flex-wrap items-center justify-between gap-2 px-4 py-2">
                <span id="proxy-mode" className="text-sm">{t.proxyMode}</span>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={desktopDisabled || testing || proxyChanged}
                    onClick={() => void testConnection()}
                  >
                    {testing ? t.testingConnection : t.testConnection}
                  </Button>
                  <Select
                    value={proxy.mode}
                    items={proxyOptions}
                    onValueChange={(mode) => {
                      if (mode === "auto" || mode === "direct") changeProxyDraft({ mode });
                      if (mode === "manual") {
                        const saved = desktopValues.proxy;
                        changeProxyDraft({ mode, url: saved.mode === "manual" ? saved.url : "" });
                      }
                    }}
                  >
                    <SelectTrigger aria-labelledby="proxy-mode" className="w-36" disabled={desktopDisabled || testing}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {proxyOptions.map(({ value, label }) => (
                          <SelectItem key={value} value={value} label={label}>{label}</SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Button
                    variant={proxyChanged ? "default" : "secondary"}
                    size="sm"
                    disabled={desktopDisabled || testing || !proxyChanged}
                    onClick={() => void saveProxy()}
                  >
                    {messages.saveProxy}
                  </Button>
                </div>
              </div>
              {proxy.mode === "manual" && (
                <div className="px-4 pb-3">
                  <div className="space-y-1.5">
                    <Input
                      aria-label={messages.proxyAddress}
                      type="text"
                      spellCheck={false}
                      autoComplete="off"
                      value={proxy.url}
                      placeholder="http://127.0.0.1:7890"
                      disabled={desktopDisabled || testing}
                      aria-invalid={invalidProxy}
                      aria-describedby={invalidProxy ? "proxy-error" : undefined}
                      onChange={(event) => changeProxyDraft({ mode: "manual", url: event.target.value })}
                    />
                    {invalidProxy && <p id="proxy-error" role="alert" className="text-sm text-destructive">{messages.invalidProxy}</p>}
                  </div>
                </div>
              )}
              {connection.status !== "idle" && (
                <p role="status" className="flex items-center gap-2 border-t px-4 py-2 text-sm">
                  {connection.status === "testing" ? (
                    <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden="true" />
                  ) : connection.status === "success" ? (
                    <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <XCircle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
                  )}
                  {connection.status === "testing"
                    ? t.testingConnection
                    : connection.status === "success"
                      ? `${t.connectionSuccess} (${connection.latency} ms)`
                      : messages.connectionError(connection.error, t.connectionFailed)}
                </p>
              )}
              <details className="border-t">
                <summary className="cursor-pointer px-4 py-3 text-sm">{messages.testOptions}</summary>
                <SettingRow
                  label={t.allowLocalNetwork}
                  checked={preferences.allowLocalNetwork}
                  disabled={testing}
                  onCheckedChange={(value) => {
                    patchPreferences({ allowLocalNetwork: value });
                    setConnection({ status: "idle" });
                  }}
                  hint={messages.localNetworkHint}
                />
                <SettingRow
                  label={messages.keepAwakeDuringTest}
                  checked={preferences.keepAwakeWhileRunning}
                  disabled={testing}
                  onCheckedChange={(value) => {
                    patchPreferences({ keepAwakeWhileRunning: value });
                    setConnection({ status: "idle" });
                  }}
                />
              </details>
            </SettingsSection>
            {desktop?.hardwareAccelerationSupported && (
              <SettingsSection title={t.performance}>
                <SettingRow
                  label={t.disableHardwareAcceleration}
                  checked={desktopValues.disableHardwareAcceleration}
                  disabled={desktopDisabled}
                  onCheckedChange={(value) => void updateDesktop({ disableHardwareAcceleration: value })}
                  status={desktopValues.disableHardwareAcceleration !== desktop.disableHardwareAccelerationAtStartup
                    ? t.restartRequired
                    : desktop.graphicsRecovery ? messages.graphicsRecovery : undefined}
                />
              </SettingsSection>
            )}
          </div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

export default App;
