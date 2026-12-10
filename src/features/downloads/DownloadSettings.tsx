import { invoke } from "@tauri-apps/api/core";
import { FolderOpenIcon } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetFooter, SheetTitle } from "@/components/ui/sheet";
import type { LanguageCode } from "@/lib/i18n";

const browsers = [
  ["brave", "Brave"],
  ["chrome", "Chrome"],
  ["chromium", "Chromium"],
  ["edge", "Edge"],
  ["firefox", "Firefox"],
  ["opera", "Opera"],
  ["safari", "Safari"],
  ["vivaldi", "Vivaldi"],
  ["whale", "Whale"],
] as const;

const modes = ["off", "browser", "file"] as const;
type CookieMode = (typeof modes)[number];
type Browser = (typeof browsers)[number][0];

type DetectedBrowser = { browser: Browser; profiles: { value: string; label: string }[] };
const browserSelectClass = "h-9 w-full rounded-2xl border border-border bg-background px-2.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&>option]:bg-popover";

type AuthSettings = {
  mode: CookieMode;
  browser: Browser | null;
  profile: string | null;
  cookieFile: string | null;
  downloadDirectory: string | null;
};

type DownloadSettingsProps = {
  language: LanguageCode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
};

const english = {
  title: "Download settings",
  directory: "Download location",
  defaultDirectory: "Default location",
  resetDirectory: "Use default location",
  directoryError: "Could not use this folder. Choose an existing folder and try again.",
  source: "Cookie source",
  off: "Off",
  browser: "From browser",
  file: "From file",
  browserLabel: "Browser",
  selectBrowser: "Select a browser",
  profile: "Profile",
  automaticProfile: "Automatic",
  selectProfile: "Select a browser profile",
  detectingBrowsers: "Detecting browsers…",
  noBrowsers: "No browsers with a usable cookie profile detected",
  browserDetectionFailed: "Browser detection failed",
  fileLabel: "Netscape cookie file",
  noFile: "No file selected",
  browse: "Browse",
  loading: "Loading settings…",
  retry: "Retry",
  cancel: "Cancel",
  save: "Save",
  saving: "Saving…",
  loadError: "Could not load download settings.",
  saveError: "Could not save download settings.",
  pickerError: "Could not open the cookie file picker.",
  browserRequired: "Select a browser.",
  invalidProfile: "Select an available browser profile.",
  fileRequired: "Choose a cookie file using Browse.",
  invalidFile: "Choose a readable Netscape-format cookie file (up to 16 MB).",
};

const simplified: typeof english = {
  title: "下载设置",
  directory: "设置下载位置",
  defaultDirectory: "默认位置",
  resetDirectory: "恢复默认位置",
  directoryError: "无法使用此文件夹，请重新选择。",
  source: "Cookie 来源",
  off: "关闭",
  browser: "从浏览器",
  file: "从文件",
  browserLabel: "浏览器",
  selectBrowser: "选择浏览器",
  profile: "配置文件",
  automaticProfile: "自动",
  selectProfile: "选择配置文件",
  detectingBrowsers: "正在检测浏览器…",
  noBrowsers: "未检测到有可用 Cookie 配置文件的浏览器",
  browserDetectionFailed: "浏览器检测失败",
  fileLabel: "Netscape Cookie 文件",
  noFile: "未选择文件",
  browse: "浏览",
  loading: "正在加载设置…",
  retry: "重试",
  cancel: "取消",
  save: "保存",
  saving: "正在保存…",
  loadError: "无法加载下载设置。",
  saveError: "无法保存下载设置。",
  pickerError: "无法打开 Cookie 文件选择器。",
  browserRequired: "请选择浏览器。",
  invalidProfile: "请选择可用的浏览器配置文件。",
  fileRequired: "请通过「浏览」选择 Cookie 文件。",
  invalidFile: "请选择可读取的 Netscape 格式 Cookie 文件（最多 16 MB）。",
};

const traditional: typeof english = {
  title: "下載設定",
  directory: "設定下載位置",
  defaultDirectory: "預設位置",
  resetDirectory: "恢復預設位置",
  directoryError: "無法使用此資料夾，請重新選擇。",
  source: "Cookie 來源",
  off: "關閉",
  browser: "從瀏覽器",
  file: "從檔案",
  browserLabel: "瀏覽器",
  selectBrowser: "選擇瀏覽器",
  profile: "設定檔",
  automaticProfile: "自動",
  selectProfile: "選擇設定檔",
  detectingBrowsers: "正在偵測瀏覽器…",
  noBrowsers: "未偵測到有可用 Cookie 設定檔的瀏覽器",
  browserDetectionFailed: "瀏覽器偵測失敗",
  fileLabel: "Netscape Cookie 檔案",
  noFile: "未選擇檔案",
  browse: "瀏覽",
  loading: "正在載入設定…",
  retry: "重試",
  cancel: "取消",
  save: "儲存",
  saving: "正在儲存…",
  loadError: "無法載入下載設定。",
  saveError: "無法儲存下載設定。",
  pickerError: "無法開啟 Cookie 檔案選擇器。",
  browserRequired: "請選擇瀏覽器。",
  invalidProfile: "請選擇可用的瀏覽器設定檔。",
  fileRequired: "請透過「瀏覽」選擇 Cookie 檔案。",
  invalidFile: "請選擇可讀取的 Netscape 格式 Cookie 檔案（最多 16 MB）。",
};

type MessageKey = keyof typeof english;
const commandErrors: Record<string, MessageKey> = {
  download_directory_unavailable: "directoryError",
  download_auth_browser_required: "browserRequired",
  download_auth_browser_unavailable: "noBrowsers",
  download_auth_invalid_profile: "invalidProfile",
  download_auth_file_required: "fileRequired",
  download_auth_file_not_selected: "fileRequired",
  download_auth_invalid_file: "invalidFile",
};

function getErrorMessage(error: unknown, fallback: MessageKey): MessageKey {
  return typeof error === "string" && Object.prototype.hasOwnProperty.call(commandErrors, error)
    ? commandErrors[error]
    : fallback;
}

export function DownloadSettings({ language, open, onOpenChange, onSaved }: DownloadSettingsProps) {
  const messages = language === "zh-Hans" ? simplified : language === "zh-Hant" ? traditional : english;
  const id = useId();
  const [settings, setSettings] = useState<AuthSettings>();
  const [detected, setDetected] = useState<DetectedBrowser[] | "failed">();
  const browserEntry = Array.isArray(detected) ? detected.find((item) => item.browser === settings?.browser) : undefined;
  const browserProfiles = browserEntry?.profiles ?? [];
  const savedProfile = settings?.profile;
  const matchingProfiles = savedProfile ? browserProfiles.filter(({ value }) => (
    value === savedProfile || value.split(/[\\/]/).pop() === savedProfile
  )) : [];
  const selectedProfile = matchingProfiles.length === 1 ? matchingProfiles[0].value : undefined;
  const profileUnavailable = Boolean(savedProfile && !selectedProfile);
  const [error, setError] = useState<MessageKey>();
  const [busy, setBusy] = useState<"save" | "pick">();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [detectAttempt, setDetectAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setSettings(undefined);
    setDetected(undefined);
    setError(undefined);
    void invoke<AuthSettings>("get_download_auth_settings").then(
      (saved) => { if (active) setSettings(saved); },
      () => { if (active) setError("loadError"); },
    );
    return () => { active = false; };
  }, [open, loadAttempt]);

  const browserMode = settings?.mode === "browser";
  useEffect(() => {
    if (!open || !browserMode) return;
    let active = true;
    setDetected(undefined);
    void invoke<DetectedBrowser[]>("detect_download_browsers").then(
      (items) => { if (active) setDetected(items); },
      () => { if (active) setDetected("failed"); },
    );
    return () => { active = false; };
  }, [open, browserMode, detectAttempt]);

  function update(changes: Partial<AuthSettings>) {
    setError(undefined);
    setSettings((current) => current && { ...current, ...changes });
  }

  async function pickPath(kind: "directory" | "cookie") {
    setBusy("pick");
    setError(undefined);
    try {
      const path = await invoke<string | null>(kind === "directory" ? "pick_download_directory" : "pick_download_cookie_file");
      if (path) update(kind === "directory" ? { downloadDirectory: path } : { cookieFile: path });
    } catch (error) {
      setError(getErrorMessage(error, kind === "directory" ? "directoryError" : "pickerError"));
    } finally {
      setBusy(undefined);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || busy || (browserMode && (!browserEntry || profileUnavailable))) return;
    setBusy("save");
    setError(undefined);
    try {
      const saved = await invoke<AuthSettings>("save_download_auth_settings", {
        settings: browserMode ? { ...settings, profile: selectedProfile ?? null } : settings,
      });
      setSettings(saved);
    } catch (error) {
      setError(getErrorMessage(error, "saveError"));
      return;
    } finally {
      setBusy(undefined);
    }
    onOpenChange(false);
    onSaved?.();
  }

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <SheetContent
        side="center"
        showCloseButton={false}
        overlayClassName="bg-black/45 supports-backdrop-filter:backdrop-blur-none"
        className="inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-2xl border transition-opacity data-[side=center]:top-0 data-[side=center]:left-0 data-[side=center]:translate-none"
      >
        <SheetTitle className="sr-only">{messages.title}</SheetTitle>
        <form onSubmit={save} className="flex min-h-0 flex-col">
          <div className="min-h-0 overflow-y-auto px-4 py-4 sm:px-5">
            {!settings && !error && <p role="status">{messages.loading}</p>}
            {settings && (
              <fieldset disabled={!!busy} className="min-w-0 space-y-4">
                <div className="grid min-w-0 grid-cols-2 items-start gap-3 sm:gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <label htmlFor={`${id}-directory`} className="block font-medium">{messages.directory}</label>
                    <div className="flex items-center gap-1.5">
                      <Input id={`${id}-directory`} className="h-9 truncate" readOnly value={settings.downloadDirectory ?? ""}
                        placeholder={messages.defaultDirectory} title={settings.downloadDirectory ?? undefined} />
                      <Button type="button" size="icon" variant="outline" className="size-9 shrink-0"
                        aria-label={messages.directory} title={messages.directory} onClick={() => void pickPath("directory")}>
                        <FolderOpenIcon aria-hidden="true" />
                      </Button>
                    </div>
                    {settings.downloadDirectory && (
                      <Button type="button" size="xs" variant="ghost" onClick={() => update({ downloadDirectory: null })}>
                        {messages.resetDirectory}
                      </Button>
                    )}
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <label htmlFor={`${id}-mode`} className="block font-medium">{messages.source}</label>
                    <Select value={settings.mode} onValueChange={(mode) => { if (mode) update({ mode }); }}>
                      <SelectTrigger id={`${id}-mode`} disabled={!!busy} className="h-9 w-full min-w-0 px-2 sm:px-3">
                        <SelectValue>{messages[settings.mode]}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {modes.map((mode) => (
                          <SelectItem key={mode} value={mode} label={messages[mode]}>{messages[mode]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {settings.mode === "browser" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid min-w-0 content-start gap-1.5">
                      <span className="font-medium">{messages.browserLabel}</span>
                      <select
                        value={browserEntry?.browser ?? ""}
                        disabled={!Array.isArray(detected) || detected.length === 0}
                        onChange={(event) => update({ browser: (event.target.value as Browser) || null, profile: null })}
                        className={browserSelectClass}
                      >
                        <option value="" disabled>{detected === undefined ? messages.detectingBrowsers : detected === "failed" ? messages.browserDetectionFailed : detected.length ? messages.selectBrowser : messages.noBrowsers}</option>
                        {browsers.filter(([value]) => Array.isArray(detected) && detected.some((item) => item.browser === value))
                          .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                    {browserEntry && browserEntry.browser !== "safari" && (
                      <label className="grid min-w-0 gap-1.5">
                        <span className="font-medium">{messages.profile}</span>
                        <select value={profileUnavailable ? "__unavailable__" : selectedProfile ?? ""} className={browserSelectClass}
                          onChange={(event) => update({ profile: event.target.value || null })}>
                          <option value="">{messages.automaticProfile}</option>
                          {profileUnavailable && <option value="__unavailable__" disabled>{messages.selectProfile}</option>}
                          {browserProfiles.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </label>
                    )}
                  </div>
                )}
                {settings.mode === "file" && (
                  <div className="space-y-1.5">
                    <label htmlFor={`${id}-file`} className="font-medium">{messages.fileLabel}</label>
                    <div className="flex items-center gap-2">
                      <Input id={`${id}-file`} readOnly value={settings.cookieFile ?? ""} placeholder={messages.noFile} title={settings.cookieFile ?? undefined} />
                      <Button type="button" variant="outline" onClick={() => void pickPath("cookie")}>
                        <FolderOpenIcon aria-hidden="true" /> {messages.browse}
                      </Button>
                    </div>
                  </div>
                )}
              </fieldset>
            )}
            {error && <p role="alert" className="mt-3 text-sm text-destructive">{messages[error]}</p>}
            {browserMode && detected === "failed" && (
              <Button type="button" variant="outline" className="mt-2" onClick={() => setDetectAttempt((attempt) => attempt + 1)}>{messages.retry}</Button>
            )}
            {!settings && error && (
              <Button type="button" variant="outline" className="mt-2" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{messages.retry}</Button>
            )}
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t px-5 py-3">
            <Button type="button" variant="outline" disabled={!!busy} onClick={() => onOpenChange(false)}>{messages.cancel}</Button>
            <Button type="submit" disabled={!settings || !!busy || (browserMode && (!browserEntry || profileUnavailable))}>{busy === "save" ? messages.saving : messages.save}</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
