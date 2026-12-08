import { invoke } from "@tauri-apps/api/core";
import { FolderOpenIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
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
const browserSelectClass = "h-8 w-full rounded-2xl bg-input/50 px-2.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&>option]:bg-popover";

type AuthSettings = {
  mode: CookieMode;
  browser: Browser | null;
  profile: string | null;
  cookieFile: string | null;
  skipSites: string[];
};

type DownloadSettingsProps = {
  language: LanguageCode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
};

const english = {
  title: "Video authentication",
  description: "Use cookies for videos that require sign-in.",
  source: "Cookie source",
  off: "Off",
  browser: "From browser",
  file: "From file",
  browserLabel: "Browser",
  selectBrowser: "Select a browser",
  profile: "Profile",
  automaticProfile: "Automatic",
  detectingBrowsers: "Detecting browsers…",
  noBrowsers: "No supported browsers detected",
  browserDetectionFailed: "Browser detection failed",
  fileLabel: "Netscape cookie file",
  noFile: "No file selected",
  browse: "Browse",
  skipSites: "Skip sites",
  skipHint: "Domain or path, e.g. example.com/videos",
  add: "Add",
  remove: "Remove",
  loading: "Loading settings…",
  retry: "Retry",
  cancel: "Cancel",
  save: "Save",
  saving: "Saving…",
  loadError: "Could not load video authentication settings.",
  saveError: "Could not save video authentication settings.",
  pickerError: "Could not open the cookie file picker.",
  browserRequired: "Select a browser.",
  invalidProfile: "Enter a browser profile name without path separators or selector characters.",
  fileRequired: "Choose a cookie file using Browse.",
  invalidFile: "Choose a readable Netscape-format cookie file (up to 16 MB).",
  invalidSite: "Enter a domain or domain/path such as example.com/videos.",
  tooManySites: "Add up to 100 site rules.",
};

const simplified: typeof english = {
  title: "视频认证",
  description: "需要登录的视频可使用 Cookie。",
  source: "Cookie 来源",
  off: "关闭",
  browser: "从浏览器",
  file: "从文件",
  browserLabel: "浏览器",
  selectBrowser: "选择浏览器",
  profile: "配置文件",
  automaticProfile: "自动",
  detectingBrowsers: "正在检测浏览器…",
  noBrowsers: "未检测到支持的浏览器",
  browserDetectionFailed: "浏览器检测失败",
  fileLabel: "Netscape Cookie 文件",
  noFile: "未选择文件",
  browse: "浏览",
  skipSites: "跳过站点",
  skipHint: "域名或路径，如 example.com/videos",
  add: "添加",
  remove: "移除",
  loading: "正在加载设置…",
  retry: "重试",
  cancel: "取消",
  save: "保存",
  saving: "正在保存…",
  loadError: "无法加载视频认证设置。",
  saveError: "无法保存视频认证设置。",
  pickerError: "无法打开 Cookie 文件选择器。",
  browserRequired: "请选择浏览器。",
  invalidProfile: "请输入浏览器配置文件名称，避免使用路径分隔符或选择器字符。",
  fileRequired: "请通过「浏览」选择 Cookie 文件。",
  invalidFile: "请选择可读取的 Netscape 格式 Cookie 文件（最多 16 MB）。",
  invalidSite: "请输入域名或域名/路径，例如 example.com/videos。",
  tooManySites: "最多可添加 100 条站点规则。",
};

const traditional: typeof english = {
  title: "影片驗證",
  description: "需要登入的影片可使用 Cookie。",
  source: "Cookie 來源",
  off: "關閉",
  browser: "從瀏覽器",
  file: "從檔案",
  browserLabel: "瀏覽器",
  selectBrowser: "選擇瀏覽器",
  profile: "設定檔",
  automaticProfile: "自動",
  detectingBrowsers: "正在偵測瀏覽器…",
  noBrowsers: "未偵測到支援的瀏覽器",
  browserDetectionFailed: "瀏覽器偵測失敗",
  fileLabel: "Netscape Cookie 檔案",
  noFile: "未選擇檔案",
  browse: "瀏覽",
  skipSites: "略過網站",
  skipHint: "網域或路徑，如 example.com/videos",
  add: "新增",
  remove: "移除",
  loading: "正在載入設定…",
  retry: "重試",
  cancel: "取消",
  save: "儲存",
  saving: "正在儲存…",
  loadError: "無法載入影片驗證設定。",
  saveError: "無法儲存影片驗證設定。",
  pickerError: "無法開啟 Cookie 檔案選擇器。",
  browserRequired: "請選擇瀏覽器。",
  invalidProfile: "請輸入瀏覽器設定檔名稱，避免使用路徑分隔符號或選擇器字元。",
  fileRequired: "請透過「瀏覽」選擇 Cookie 檔案。",
  invalidFile: "請選擇可讀取的 Netscape 格式 Cookie 檔案（最多 16 MB）。",
  invalidSite: "請輸入網域或網域/路徑，例如 example.com/videos。",
  tooManySites: "最多可新增 100 條網站規則。",
};

type MessageKey = keyof typeof english;
const commandErrors: Record<string, MessageKey> = {
  download_auth_browser_required: "browserRequired",
  download_auth_invalid_profile: "invalidProfile",
  download_auth_file_required: "fileRequired",
  download_auth_file_not_selected: "fileRequired",
  download_auth_invalid_file: "invalidFile",
  download_auth_invalid_site: "invalidSite",
  download_auth_too_many_sites: "tooManySites",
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
  const browserProfiles = Array.isArray(detected) ? detected.find((item) => item.browser === settings?.browser)?.profiles ?? [] : [];
  const [siteDraft, setSiteDraft] = useState("");
  const [error, setError] = useState<MessageKey>();
  const [busy, setBusy] = useState<"save" | "pick">();
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setSettings(undefined);
    setSiteDraft("");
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
  }, [open, browserMode]);

  function update(changes: Partial<AuthSettings>) {
    setError(undefined);
    setSettings((current) => current && { ...current, ...changes });
  }

  function withSite(sites: string[], site: string) {
    const rule = site.trim();
    return rule && !sites.includes(rule) ? [...sites, rule] : sites;
  }

  function addSite() {
    if (!settings) return;
    const sites = withSite(settings.skipSites, siteDraft);
    if (sites.length > 100) {
      setError("tooManySites");
      return;
    }
    update({ skipSites: sites });
    setSiteDraft("");
  }

  async function pickFile() {
    setBusy("pick");
    setError(undefined);
    try {
      const path = await invoke<string | null>("pick_download_cookie_file");
      if (path) update({ cookieFile: path });
    } catch (error) {
      setError(getErrorMessage(error, "pickerError"));
    } finally {
      setBusy(undefined);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || busy) return;
    setBusy("save");
    setError(undefined);
    try {
      const saved = await invoke<AuthSettings>("save_download_auth_settings", {
        settings: { ...settings, skipSites: withSite(settings.skipSites, siteDraft) },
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
      <SheetContent side="center" showCloseButton={false} className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-2xl border">
        <SheetHeader className="shrink-0 px-5 py-4 text-left">
          <SheetTitle>{messages.title}</SheetTitle>
          <SheetDescription>{messages.description}</SheetDescription>
        </SheetHeader>
        <form onSubmit={save} className="flex min-h-0 flex-col">
          <div className="overflow-y-auto px-5 pb-5">
            {!settings && !error && <p role="status">{messages.loading}</p>}
            {settings && (
              <fieldset disabled={!!busy} className="min-w-0 space-y-5">
                <div className="space-y-1.5">
                  <label htmlFor={`${id}-mode`} className="block font-medium">{messages.source}</label>
                  <Select value={settings.mode} onValueChange={(mode) => { if (mode) update({ mode }); }}>
                    <SelectTrigger id={`${id}-mode`} disabled={!!busy} className="w-full sm:w-52">
                      <SelectValue>{messages[settings.mode]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {modes.map((mode) => (
                        <SelectItem key={mode} value={mode} label={messages[mode]}>{messages[mode]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {settings.mode === "browser" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid min-w-0 content-start gap-1.5">
                      <span className="font-medium">{messages.browserLabel}</span>
                      <select
                        value={settings.browser ?? ""}
                        onChange={(event) => update({ browser: (event.target.value as Browser) || null, profile: null })}
                        className={browserSelectClass}
                      >
                        <option value="" disabled>{detected === undefined ? messages.detectingBrowsers : detected === "failed" ? messages.browserDetectionFailed : detected.length ? messages.selectBrowser : messages.noBrowsers}</option>
                        {browsers.filter(([value]) => value === settings.browser || (Array.isArray(detected) && detected.some((item) => item.browser === value)))
                          .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                    {settings.browser && settings.browser !== "safari" && (
                      <label className="grid min-w-0 gap-1.5">
                        <span className="font-medium">{messages.profile}</span>
                        <select value={settings.profile ?? ""} className={browserSelectClass}
                          onChange={(event) => update({ profile: event.target.value || null })}>
                          <option value="">{messages.automaticProfile}</option>
                          {settings.profile && !browserProfiles.some(({ value }) => value === settings.profile) && (
                            <option value={settings.profile}>{settings.profile}</option>
                          )}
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
                      <Button type="button" variant="outline" onClick={() => void pickFile()}>
                        <FolderOpenIcon aria-hidden="true" /> {messages.browse}
                      </Button>
                    </div>
                  </div>
                )}
                <div className="space-y-2 border-t pt-4">
                  <label htmlFor={`${id}-site`} className="font-medium">{messages.skipSites}</label>
                  <p id={`${id}-site-hint`} className="text-xs text-muted-foreground">{messages.skipHint}</p>
                  <div className="flex gap-2">
                    <Input
                      id={`${id}-site`}
                      aria-describedby={`${id}-site-hint`}
                      value={siteDraft}
                      maxLength={512}
                      placeholder="example.com/videos"
                      onChange={(event) => { setSiteDraft(event.target.value); setError(undefined); }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          addSite();
                        }
                      }}
                    />
                    <Button type="button" variant="outline" disabled={!siteDraft.trim()} onClick={addSite}>
                      <PlusIcon aria-hidden="true" /> {messages.add}
                    </Button>
                  </div>
                  {settings.skipSites.length > 0 && (
                    <ul className="flex flex-wrap gap-2" aria-label={messages.skipSites}>
                      {settings.skipSites.map((site) => (
                        <li key={site} className="flex min-w-0 max-w-full items-center gap-1 rounded-full bg-secondary py-0.5 pr-1 pl-2.5 text-xs text-secondary-foreground">
                          <span className="truncate" title={site}>{site}</span>
                          <Button type="button" size="icon-xs" variant="ghost" aria-label={`${messages.remove} ${site}`} onClick={() => update({ skipSites: settings.skipSites.filter((rule) => rule !== site) })}>
                            <XIcon aria-hidden="true" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </fieldset>
            )}
            {error && <p role="alert" className="mt-3 text-sm text-destructive">{messages[error]}</p>}
            {!settings && error && (
              <Button type="button" variant="outline" className="mt-2" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{messages.retry}</Button>
            )}
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t px-5 py-3">
            <Button type="button" variant="outline" disabled={!!busy} onClick={() => onOpenChange(false)}>{messages.cancel}</Button>
            <Button type="submit" disabled={!settings || !!busy}>{busy === "save" ? messages.saving : messages.save}</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
