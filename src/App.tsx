import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  lazy,
  Suspense,
  type CSSProperties,
  type MouseEvent,
} from "react";
import {
  Download,
  Package,
  Puzzle,
  Maximize2,
  Minus,
  Settings,
  X,
  LoaderCircle,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { Channel, isTauri, invoke } from "@tauri-apps/api/core";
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
import {
  languages,
  resolveSystemLanguage,
  translations,
  getSettingsMessages,
  getDownloadMessages,
  colorSchemeMessages,
  type LanguageCode,
} from "@/lib/i18n";
import { isRunnable, type DownloadTask } from "@/features/downloads/queue";
import "./App.css";

const DownloadPage = lazy(() => import("@/features/downloads/DownloadPage").then((module) => ({ default: module.DownloadPage })));
const DependenciesPage = lazy(() => import("@/DependenciesPage").then((module) => ({ default: module.DependenciesPage })));


type Page = "download" | "plugins" | "dependencies" | "settings";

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
const colorSchemeKey = "qt-hook-color-scheme";
const colorSchemes = ["neutral", "stone", "zinc", "mauve", "olive", "mist", "taupe"] as const;
type ColorScheme = (typeof colorSchemes)[number];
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

function isColorScheme(value: string | null): value is ColorScheme {
  return !!value && colorSchemes.includes(value as ColorScheme);
}

function getInitialColorScheme(): ColorScheme {
  try {
    const saved = localStorage.getItem(colorSchemeKey);
    if (isColorScheme(saved)) return saved;
  } catch { /* Use neutral. */ }
  return "neutral";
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

function AppSidebar({ language, page, onPageChange }: {
  language: LanguageCode;
  page: Page;
  onPageChange: (page: Page) => void;
}) {
  const t = translations[language];
  const messages = getDownloadMessages(language);
  const { setOpenMobile } = useSidebar();
  const pages = [
    { id: "download", label: messages.download, icon: Download },
    { id: "plugins", label: messages.plugins, icon: Puzzle },
    { id: "dependencies", label: messages.dependencies, icon: Package },
  ] as const;
  function navigate(next: Page) {
    onPageChange(next);
    setOpenMobile(false);
  }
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
      <nav aria-label={messages.navigation} className="min-h-0 flex-1 overflow-y-auto px-3">
        <SidebarMenu>
          {pages.map(({ id, label, icon: Icon }) => (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton type="button" className="h-9 gap-3" isActive={page === id}
                aria-current={page === id ? "page" : undefined} onClick={() => navigate(id)}>
                <Icon aria-hidden="true" />
                <span>{label}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </nav>
      <SidebarSeparator className="mx-3 data-horizontal:w-auto" />
      <SidebarFooter className="px-3 py-3">
        <nav aria-label={t.preferences}>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton type="button" className="h-9 gap-3" isActive={page === "settings"}
                aria-current={page === "settings" ? "page" : undefined} onClick={() => navigate("settings")}>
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

function ColorSchemeSettings({ colorScheme, onColorSchemeChange, language }: {
  colorScheme: ColorScheme;
  onColorSchemeChange: (scheme: ColorScheme) => void;
  language: LanguageCode;
}) {
  const [label, ...options] = colorSchemeMessages[language];
  return (
    <div className="flex min-h-15 flex-wrap items-center justify-between gap-3 px-4 py-2">
      <h3 className="text-sm font-medium">{label}</h3>
      <Select value={colorScheme} onValueChange={(value) => {
        if (isColorScheme(value)) onColorSchemeChange(value);
      }}>
        <SelectTrigger aria-label={label} className="h-9 w-36 rounded-xl">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {colorSchemes.map((scheme, index) => (
            <SelectItem key={scheme} value={scheme}>{options[index]}</SelectItem>
          ))}
        </SelectContent>
      </Select>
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
  const id = useId();
  return (
    <div className="flex min-h-[50px] items-center justify-between gap-4 border-b px-4 py-2 last:border-b-0">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm">{label}</label>
        {hint && <p id={`${id}-hint`} className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        {status && <p role="status" className="mt-0.5 text-xs text-muted-foreground">{status}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange}
        aria-label={label} aria-describedby={hint ? `${id}-hint` : undefined} disabled={disabled} />
    </div>
  );
}

function SettingsSection({
  title,
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border bg-card px-4 pt-3 sm:px-5">
      {title && (
        <h2 className="flex min-h-10 items-center border-b pb-2 text-sm font-semibold">
          {title}
        </h2>
      )}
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
  const [page, setPage] = useState<Page>("download");
  const [dependenciesOpened, setDependenciesOpened] = useState(false);

  function changePage(nextPage: Page) {
    if (nextPage === "dependencies") setDependenciesOpened(true);
    setPage(nextPage);
  }
  const [queue, setQueue] = useState<DownloadTask[]>([]);
  const [downloading, setDownloading] = useState(false);

  const previewTask = queue.find((task) => !task.previewResolved);
  const previewId = previewTask?.id;
  const previewUrl = previewTask?.url;
  const previewRevision = previewTask?.previewRevision;
  useEffect(() => {
    if (!isTauri() || !previewId || !previewUrl) return;
    let currentRequest = true;
    type Preview = { title?: string | null; thumbnail?: string | null; duration?: number | null; heights?: number[] };
    function applyPreview(preview?: Preview, error?: unknown) {
      if (!currentRequest) return;
      setQueue((current) => current.map((task) => task.id === previewId ? {
        ...task,
        title: preview?.title || undefined,
        thumbnail: preview?.thumbnail || undefined,
        duration: preview?.duration ?? undefined,
        heights: preview?.heights,
        selectedHeight: task.selectedHeight !== undefined && preview?.heights?.includes(task.selectedHeight) ? task.selectedHeight : undefined,
        previewResolved: true,
        previewNeedsAuth: error === "preview_youtube_auth_required",
      } : task));
    }
    void invoke<Preview>("get_download_preview", { url: previewUrl }).then(applyPreview, (error: unknown) => applyPreview(undefined, error));
    return () => { currentRequest = false; };
  }, [previewId, previewUrl, previewRevision]);

  async function startDownloads() {
    if (!isTauri() || downloading) return;
    const requests = queue
      .filter(isRunnable)
      .map(({ id, url, quality, heights, selectedHeight, format }) => {
        const exactHeight = selectedHeight !== undefined && !!heights?.includes(selectedHeight);
        return { id, url, quality: exactHeight ? `${selectedHeight}p` : quality, exactHeight, format };
      });
    if (!requests.length) return;

    type TaskEvent =
      | { id: string; status: "running"; percent: number }
      | { id: string; status: "completed"; path: string; height?: number | null }
      | { id: string; status: "cancelled" }
      | { id: string; status: "failed"; error: string };
    const ids = new Set(requests.map(({ id }) => id));
    const terminal = new Set<string>();
    function apply(event: TaskEvent) {
      if (!ids.has(event.id) || terminal.has(event.id)) return;
      if (event.status !== "running") terminal.add(event.id);
      setQueue((current) => current.map((task) => task.id === event.id ? {
        ...task,
        status: event.status,
        error: event.status === "failed" ? event.error : undefined,
        progress: event.status === "running" ? event.percent : undefined,
        outputPath: event.status === "completed" ? event.path : undefined,
        outputHeight: event.status === "completed" ? event.height ?? undefined : undefined,
        submitted: event.status === "running",
      } : task));
    }

    setDownloading(true);
    setQueue((current) => current.map((task) => ids.has(task.id) ? { ...task, submitted: true } : task));
    const events = new Channel<TaskEvent>(apply);
    try {
      const results = await invoke<TaskEvent[]>("run_download_queue", { requests, events });
      results.forEach(apply);
    } catch (error) {
      if (error !== "download_busy") {
        for (const { id } of requests) apply({ id, status: "failed", error: typeof error === "string" ? error : "download_failed" });
      }
    } finally {
      events.onmessage = () => {};
      setDownloading(false);
      setQueue((current) => current.map((task) => ids.has(task.id) && task.submitted ? { ...task, submitted: false } : task));
    }
  }
  const [colorScheme, setColorScheme] = useState<ColorScheme>(getInitialColorScheme);
  const [language, setLanguage] = useState<LanguageCode>(getInitialLanguage);
  const [preferences, setPreferences] = useState<Preferences>(
    getInitialPreferences,
  );
  const [connection, setConnection] = useState<ConnectionResult>({ status: "idle" });
  const [proxyDraft, setProxyDraft] = useState<ProxySettings>();
  const [invalidProxy, setInvalidProxy] = useState(false);
  const [desktop, setDesktop] = useState<DesktopSnapshot>();
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);
  const [settingsLoadAttempt, setSettingsLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const settingsWriteInFlight = useRef(false);
  const [saveError, setSaveError] = useState(false);
  const [saveConfirmed, setSaveConfirmed] = useState(false);
  const [proxyUrlDraft, setProxyUrlDraft] = useState("");
  const native = isTauri();
  const t = translations[language];
  const messages = getSettingsMessages(language);
  useLayoutEffect(() => {
    document.documentElement.dataset.colorScheme = colorScheme;
  }, [colorScheme]);
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = "ltr";
    if (native) saveTrayLanguage(language);
  }, [language, native]);
  useEffect(() => {
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(preferences));
    } catch {
      /* Window-scoped settings remain active. */
    }
  }, [preferences]);
  useEffect(() => {
    if (!native) return;
    let active = true;
    setSettingsLoading(true);
    setSettingsLoadFailed(false);
    void invoke<DesktopSnapshot>("desktop_settings")
      .then((snapshot) => {
        if (!active) return;
        setDesktop(snapshot);
        setProxyUrlDraft(snapshot.settings.proxy.mode === "manual" ? snapshot.settings.proxy.url : "");
      })
      .catch(() => {
        if (active) setSettingsLoadFailed(true);
      })
      .finally(() => {
        if (active) setSettingsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [native, settingsLoadAttempt]);

  function patchPreferences(patch: Partial<Preferences>) {
    setPreferences((current) => ({ ...current, ...patch }));
  }
  function changeColorScheme(next: ColorScheme) {
    setColorScheme(next);
    try {
      localStorage.setItem(colorSchemeKey, next);
    } catch {
      /* Session-only preference. */
    }
  }
  function changeLanguage(nextLanguage: LanguageCode) {
    setLanguage(nextLanguage);
    try {
      localStorage.setItem(languageKey, nextLanguage);
    } catch {
      /* Session-only preference. */
    }
  }
  async function updateDesktop(update: Partial<DesktopSettings>) {
    if (!desktop || settingsWriteInFlight.current) return false;
    const settings = { ...desktop.settings, ...update };
    settingsWriteInFlight.current = true;
    setSaving(true);
    setSaveError(false);
    setSaveConfirmed(false);
    try {
      const saved = await invoke<DesktopSettings>("save_desktop_settings", { settings });
      setDesktop((current) => current ? { ...current, settings: saved } : current);
      if (update.proxy && saved.proxy.mode === "manual") setProxyUrlDraft(saved.proxy.url);
      setSaveConfirmed(true);
      return true;
    } catch (error) {
      if (error === "invalidProxy" && update.proxy) setInvalidProxy(true);
      else setSaveError(true);
      return false;
    } finally {
      settingsWriteInFlight.current = false;
      setSaving(false);
    }
  }

  async function toggleAutostart(enabled: boolean) {
    if (!desktop || settingsWriteInFlight.current) return;
    settingsWriteInFlight.current = true;
    setSaving(true);
    setSaveError(false);
    setSaveConfirmed(false);
    try {
      const actual = await invoke<boolean>("set_launch_at_startup", { enabled });
      setDesktop((current) => current ? { ...current, launchAtStartup: actual } : current);
      setSaveError(actual !== enabled);
      setSaveConfirmed(actual === enabled);
    } catch {
      setSaveError(true);
      // The OS operation can succeed before its status query fails.
      const snapshot = await invoke<DesktopSnapshot>("desktop_settings").catch(() => undefined);
      setDesktop((current) => current ? { ...current, launchAtStartup: snapshot?.launchAtStartup ?? null } : current);
    } finally {
      settingsWriteInFlight.current = false;
      setSaving(false);
    }
  }

  function changeProxyDraft(draft: ProxySettings) {
    if (draft.mode === "manual") setProxyUrlDraft(draft.url);
    setProxyDraft(draft);
    setSaveConfirmed(false);
    setSaveError(false);
    setInvalidProxy(false);
    setConnection({ status: "idle" });
  }

  async function saveProxy() {
    if (proxyChanged && !testing && await updateDesktop({ proxy })) {
      setProxyDraft(undefined);
      setSaveError(false);
    }
  }

  async function testConnection() {
    if (desktopDisabled || testing || proxyChanged || settingsWriteInFlight.current) return;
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

  const pageMessages = getDownloadMessages(language);
  const desktopValues = desktop?.settings ?? defaultDesktop;
  const desktopDisabled = !desktop || settingsLoading || settingsLoadFailed || saving;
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
      <AppSidebar language={language} page={page} onPageChange={changePage} />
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
            {page === "settings" ? t.settings : pageMessages[page]}
          </h1>
          <WindowControls t={t} />
        </header>
        <Suspense fallback={page === "download" && <main className="min-h-0 flex-1" aria-busy="true" />}>
          <DownloadPage language={language} active={page === "download"} queue={queue} setQueue={setQueue} downloading={downloading} onStartDownloads={startDownloads} />
        </Suspense>
        {dependenciesOpened && (
          <Suspense fallback={page === "dependencies" && <main className="min-h-0 flex-1" aria-busy="true" />}>
            <DependenciesPage language={language} active={page === "dependencies"} />
          </Suspense>
        )}
        {page === "plugins" ? (
          <main className="grid min-h-0 flex-1 place-items-center px-4 text-sm text-muted-foreground">
            {pageMessages.noPlugins}
          </main>
        ) : page === "settings" ? <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-3 py-4 @container sm:px-5 sm:py-6">
            {settingsLoading && (
              <p role="status" className="rounded-lg border bg-card px-3.5 py-3 text-sm text-muted-foreground">{messages.loadingSettings}</p>
            )}
            {settingsLoadFailed && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-3">
                <p className="text-sm text-destructive">{messages.settingsLoadError}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => setSettingsLoadAttempt((attempt) => attempt + 1)}>
                  {messages.retrySettings}
                </Button>
              </div>
            )}
            {saveError && !settingsLoadFailed && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-sm text-destructive">
                {messages.settingsError}
              </p>
            )}
            {saving && <p role="status" className="text-xs text-muted-foreground">{messages.saving}</p>}
            {saveConfirmed && !saving && <p role="status" className="text-xs text-emerald-400">{messages.saved}</p>}
            <SettingsSection title={t.appearance}>
              <LanguageSettings
                language={language}
                onChange={changeLanguage}
                t={t}
              />
              <ColorSchemeSettings
                colorScheme={colorScheme}
                onColorSchemeChange={changeColorScheme}
                language={language}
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
                hint={native && desktop && trayBehaviorDisabled ? t.trayFeatureNote : undefined}
              />
              <SettingRow
                label={t.minimizeToTrayOnClose}
                checked={desktopValues.minimizeToTrayOnClose}
                disabled={trayBehaviorDisabled}
                onCheckedChange={(value) =>
                  void updateDesktop({ minimizeToTrayOnClose: value })
                }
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
                      if (mode === "manual") changeProxyDraft({ mode, url: proxyUrlDraft });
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
            </SettingsSection>
            <SettingsSection title={messages.testOptions}>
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
        </main> : null}
      </SidebarInset>
    </SidebarProvider>
  );
}

export default App;
