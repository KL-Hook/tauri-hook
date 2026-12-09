import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import {
  ListChecks, FolderOpen, Settings2, FileVideo, Globe2, Music2, Play, Trash2, Maximize2, Minus, X, ClipboardPaste, ListPlus, Ban,
} from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { DownloadSettings } from "@/DownloadSettings";
import { completedResolution, effectiveQuality, youtubeCovers, youtubeVideoId } from "@/lib/download-media";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getDownloadMessages, translations, type LanguageCode } from "@/lib/i18n";

function DownloadWindowControls({ language }: { language: LanguageCode }) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const current = getCurrentWindow();
    let disposed = false;
    const sync = () => void current.isMaximized().then((value) => { if (!disposed) setMaximized(value); }).catch(() => {});
    const subscriptions = [current.onResized(sync), current.onScaleChanged(sync)];
    sync();
    return () => {
      disposed = true;
      for (const subscription of subscriptions) void subscription.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);
  if (!isTauri()) return null;
  const current = getCurrentWindow();
  const t = translations[language];
  return (
    <div className="no-drag flex shrink-0 items-center gap-1 px-2" dir="ltr">
      <button type="button" aria-label={t.minimize} title={t.minimize} className="window-control" onClick={() => void current.minimize()}><Minus aria-hidden="true" /></button>
      <button type="button" aria-label={maximized ? t.restore : t.maximize} title={maximized ? t.restore : t.maximize} className="window-control" onClick={() => void current.toggleMaximize().then(() => current.isMaximized()).then(setMaximized)}>{maximized ? <span className="window-restore-icon" aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}</button>
      <button type="button" aria-label={t.close} title={t.close} className="window-control window-control-close" onClick={() => void current.close()}><X aria-hidden="true" /></button>
    </div>
  );
}

export type DownloadTask = {
  id: string;
  url: string;
  host: string;
  quality?: string;
  format: string;
  status?: QueueStatus;
  error?: string;
  progress?: number;
  outputPath?: string;
  title?: string;
  thumbnail?: string;
  duration?: number;
  previewResolved?: boolean;
  previewNeedsAuth?: boolean;
  previewRevision?: number;
  heights?: number[];
  selectedHeight?: number;
  outputHeight?: number;
  submitted?: boolean;
};

function canRemoveTask(task: DownloadTask) {
  return !task.submitted && task.status !== "running";
}

function canChangeResolution(task: DownloadTask) {
  return Boolean(task.quality) && !task.submitted
    && (!task.status || task.status === "waiting" || task.status === "failed");
}

function parseDownloadUrl(value: string): URL {
  const url = new URL(value.trim());
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error();
  if (["www.bilibili.com", "bilibili.com", "m.bilibili.com"].includes(url.hostname)
    && /^\/video\/(?:BV[\da-z]+|av\d+)\/?$/i.test(url.pathname)) {
    for (const key of ["spm_id_from", "trackid", "vd_source"]) url.searchParams.delete(key);
  }
  return url;
}

function TaskThumbnail({ task }: { task: DownloadTask }) {
  const [loadedCover, setLoadedCover] = useState<string>();
  const [failedCovers, setFailedCovers] = useState<string[]>([]);
  const [nativeCover, setNativeCover] = useState<string>();
  const [requestNativeCover, setRequestNativeCover] = useState(false);
  const videoId = youtubeVideoId(task.url);

  useEffect(() => {
    if (videoId && !loadedCover && (!task.thumbnail || failedCovers.includes(task.thumbnail))) {
      setRequestNativeCover(true);
    }
  }, [videoId, loadedCover, task.thumbnail, failedCovers]);

  useEffect(() => {
    if (!videoId || !isTauri() || !requestNativeCover) return;
    let disposed = false;
    let objectUrl: string | undefined;
    void invoke<ArrayBuffer>("get_youtube_cover", { videoId }).then((bytes) => {
      if (disposed) return;
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
      setNativeCover(objectUrl);
    }, () => {});
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [videoId, requestNativeCover]);

  // Keep a successfully displayed image when metadata or task state changes.
  const cover = [loadedCover, task.thumbnail, nativeCover, ...youtubeCovers(task.url)]
    .find((candidate) => candidate && !failedCovers.includes(candidate));
  let duration: string | undefined;
  if (task.duration && Number.isFinite(task.duration) && task.duration > 0) {
    const seconds = Math.floor(task.duration);
    const minutes = Math.floor(seconds / 60);
    duration = `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
  }
  return (
    <div className="relative grid h-16 w-24 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
      {cover ? (
        <img src={cover} alt="" className="size-full object-cover" loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={() => setLoadedCover(cover)}
          onError={() => setFailedCovers((current) => current.includes(cover) ? current : [...current, cover])} />
      ) : task.quality ? <FileVideo aria-hidden="true" className="size-6" /> : <Music2 aria-hidden="true" className="size-6" />}
      {duration && <span className="absolute right-1 bottom-1 rounded bg-black/75 px-1 text-xs text-white tabular-nums">{duration}</span>}
    </div>
  );
}
const filters = ["all", "waiting", "running", "completed", "failed", "cancelled"] as const;
type QueueStatus = Exclude<(typeof filters)[number], "all">;
const qualityOptions = ["best", "4320p", "2160p", "1440p", "1080p", "720p", "480p", "360p"] as const;
type QualityKey = (typeof qualityOptions)[number];
const MAX_QUEUE_TASKS = 1000;
const queueBadgeClass = "rounded bg-muted px-1.5 py-0.5";
const statusColors: Record<QueueStatus, string> = {
  waiting: "bg-amber-100/10 text-amber-100 dark:text-amber-200",
  running: "bg-yellow-400/15 text-yellow-300",
  completed: "bg-emerald-400/15 text-emerald-300",
  failed: "bg-destructive/15 text-red-300",
  cancelled: "bg-muted text-muted-foreground",
};

function siteBadge(host: string) {
  const domain = host.replace(/^www\./, "");
  if (domain === "bilibili.com" || domain.endsWith(".bilibili.com") || domain === "b23.tv") {
    return { label: "bilibili.com", color: "bg-pink-400/15 text-pink-300" };
  }
  if (domain === "youtube.com" || domain.endsWith(".youtube.com") || domain === "youtu.be" || domain === "youtube-nocookie.com") {
    return { label: "youtube.com", color: "bg-red-400/15 text-red-300" };
  }
  return { label: domain, color: "bg-muted" };
}

function OptionSelect({ label, value, options, labels, onChange }: {
  label: string;
  value: string;
  options: string[];
  labels?: Record<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={(next) => { if (next) onChange(next); }}>
      <SelectTrigger aria-label={label} className="h-9 min-w-24 rounded-xl border-border bg-card">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => <SelectItem key={option} value={option}>{labels?.[option] ?? option}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export function DownloadPage({ language, active, queue, setQueue, downloading, onStartDownloads, onStartWindowDrag }: {
  language: LanguageCode;
  active: boolean;
  queue: DownloadTask[];
  setQueue: React.Dispatch<React.SetStateAction<DownloadTask[]>>;
  downloading: boolean;
  onStartDownloads: () => Promise<void>;
  onStartWindowDrag: (event: MouseEvent<HTMLElement>) => void;
}) {
  const t = getDownloadMessages(language);
  const [link, setLink] = useState("");
  const [mode, setMode] = useState<"video" | "audio">("video");
  const [quality, setQuality] = useState<QualityKey>("1080p");
  const [videoFormat, setVideoFormat] = useState("MP4");
  const [audioFormat, setAudioFormat] = useState("MP3");
  const [filter, setFilter] = useState<(typeof filters)[number]>("all");
  const [error, setError] = useState<"invalidLink" | "duplicateLink" | "clipboardUnavailable" | "queueFull" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [folderError, setFolderError] = useState<string>();
  const [cancelError, setCancelError] = useState<string>();
  const [cancelling, setCancelling] = useState<Set<string>>(() => new Set());
  const cancelErrorText = language === "zh-Hans" ? "无法取消下载，请重试。"
    : language === "zh-Hant" ? "無法取消下載，請重試。" : "Could not cancel the download. Try again.";

  async function cancelTask(id: string) {
    setCancelError(undefined);
    setCancelling((current) => new Set(current).add(id));
    try {
      await invoke<boolean>("cancel_download", { id });
    } catch {
      setCancelError(id);
    } finally {
      setCancelling((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const labels = language === "zh-Hans"
    ? { settings: "视频认证", select: "选择", exitSelection: "取消选择", folder: "打开所在文件夹", folderError: "无法打开所在文件夹", remove: "删除任务", close: "关闭已完成任务", cancelDownload: "取消下载", selectAll: "全选", selectTask: "选择任务", deleteSelected: "删除所选", retryQuality: "重试读取分辨率", checkingQuality: "正在读取分辨率…", qualityUnavailable: "未获取到分辨率", qualityNeedsAuth: "YouTube 要求登录验证" }
    : language === "zh-Hant"
      ? { settings: "影片驗證", select: "選擇", exitSelection: "取消選擇", folder: "開啟所在資料夾", folderError: "無法開啟所在資料夾", remove: "刪除工作", close: "關閉已完成工作", cancelDownload: "取消下載", selectAll: "全選", selectTask: "選擇工作", deleteSelected: "刪除所選", retryQuality: "重試讀取解析度", checkingQuality: "正在讀取解析度…", qualityUnavailable: "未取得解析度", qualityNeedsAuth: "YouTube 要求登入驗證" }
      : { settings: "Video authentication", select: "Select", exitSelection: "Exit selection", folder: "Open containing folder", folderError: "Could not open the containing folder", remove: "Remove task", close: "Dismiss completed task", cancelDownload: "Cancel download", selectAll: "Select all", selectTask: "Select task", deleteSelected: "Delete selected", retryQuality: "Retry resolution check", checkingQuality: "Checking resolutions…", qualityUnavailable: "Resolutions unavailable", qualityNeedsAuth: "YouTube requires sign-in verification" };
  const queueFull = language === "zh-Hans" ? "队列最多可添加 1000 项。" : language === "zh-Hant" ? "佇列最多可新增 1000 項。" : "The queue can hold up to 1000 tasks.";
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchInput, setBatchInput] = useState("");
  const [batchError, setBatchError] = useState<string>();
  const activeFilter = filter !== "all" && queue.some((task) => (task.status ?? "waiting") === filter) ? filter : "all";
  const visibleTasks = activeFilter === "all" ? queue : queue.filter((task) => (task.status ?? "waiting") === activeFilter);
  const selectableTasks = visibleTasks.filter(canRemoveTask);
  const selectedCount = selectableTasks.filter(({ id }) => selectedIds.has(id)).length;
  const allSelected = selectedCount > 0 && selectedCount === selectableTasks.length;
  const runnable = queue.filter((task) => (task.status ?? "waiting") === "waiting" || task.status === "failed" || task.status === "cancelled").length;
  const errors = language === "zh-Hans" ? {
    cookieBrowser: "所选浏览器或配置文件已不可用，请在「视频认证」中重新选择。",
    cookieFile: "无法读取 Cookie 文件，请在「视频认证」中重新选择。",
    yt_dlp_unavailable: "请在依赖页选择可用的 yt-dlp。", ffmpeg_required: "此任务需要 FFmpeg。请在依赖页安装后重试。",
    ffmpeg_or_format_unavailable: "找不到符合设置的单文件。安装 FFmpeg 后可合并音视频，也可调整格式或分辨率。",
    format_unavailable: "没有符合所选格式或分辨率的资源。", output_unavailable: "无法访问下载目录。", download_failed: "下载未完成，请检查链接、网络或所选格式。",
  } : language === "zh-Hant" ? {
    cookieBrowser: "所選瀏覽器或設定檔已無法使用，請在「影片驗證」中重新選擇。",
    cookieFile: "無法讀取 Cookie 檔案，請在「影片驗證」中重新選擇。",
    yt_dlp_unavailable: "請在依賴頁選擇可用的 yt-dlp。", ffmpeg_required: "此工作需要 FFmpeg。請在依賴頁安裝後重試。",
    ffmpeg_or_format_unavailable: "找不到符合設定的單一檔案。安裝 FFmpeg 後可合併影音，也可調整格式或解析度。",
    format_unavailable: "沒有符合所選格式或解析度的資源。", output_unavailable: "無法存取下載目錄。", download_failed: "下載未完成，請檢查連結、網路或所選格式。",
  } : {
    cookieBrowser: "The selected browser or profile is unavailable. Select it again in Video authentication.",
    cookieFile: "Could not read the cookie file. Select it again in Video authentication.",
    yt_dlp_unavailable: "Select an available yt-dlp version in Dependencies.", ffmpeg_required: "This task needs FFmpeg. Install it in Dependencies and retry.",
    ffmpeg_or_format_unavailable: "No single file matches these settings. Install FFmpeg to merge video and audio, or change the format or resolution.",
    format_unavailable: "No media matches the selected format or resolution.", output_unavailable: "The Downloads folder is unavailable.", download_failed: "Download failed. Check the link, connection, or selected format.",
  };
  const downloadError = (code: string) => {
    switch (code) {
      case "download_auth_browser_required":
      case "download_auth_browser_unavailable":
      case "download_auth_invalid_profile":
        return errors.cookieBrowser;
      case "download_auth_file_required":
      case "download_auth_invalid_file":
        return errors.cookieFile;
      default:
        return Object.prototype.hasOwnProperty.call(errors, code) ? errors[code as keyof typeof errors] : errors.download_failed;
    }
  };
  const format = mode === "video" ? videoFormat : audioFormat;

  function addLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let url: URL;
    try {
      url = parseDownloadUrl(link);
    } catch {
      setError("invalidLink");
      return;
    }
    if (queue.some((task) => task.url === url.href)) {
      setError("duplicateLink");
      return;
    }
    if (queue.length >= MAX_QUEUE_TASKS) {
      setError("queueFull");
      return;
    }
    const nextTask: DownloadTask = {
      id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
      url: url.href, host: url.hostname,
      quality: mode === "video" ? quality : undefined,
      format,
    };
    setQueue((current) => [...current, nextTask]);
    setLink("");
    setError(null);
    setFilter("all");
  }

  async function pasteLink() {
    try {
      const value = isTauri() ? await invoke<string>("paste_download_link") : await navigator.clipboard.readText();
      if (value.trim()) {
        setLink(value.trim());
        setError(null);
      }
    } catch {
      setError("clipboardUnavailable");
    }
  }

  function changeDefaultQuality(value: QualityKey) {
    setQuality(value);
    setQueue((current) => current.map((task) => canChangeResolution(task)
      ? { ...task, quality: value, selectedHeight: undefined }
      : task));
  }

  function toggleSelectionMode() {
    setSelectionMode(!selectionMode);
    setSelectedIds(new Set());
  }

  function toggleSelection(ids: string[], checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function removeTasks(ids: string[]) {
    const removing = new Set(ids);
    setQueue((current) => current.filter((task) => !removing.has(task.id) || !canRemoveTask(task)));
    toggleSelection(ids, false);
    setFolderError((current) => current && removing.has(current) ? undefined : current);
  }

  function retryQuality(id: string) {
    setQueue((current) => current.map((task) => task.id === id && !task.submitted && canRemoveTask(task)
      ? { ...task, previewResolved: false, previewRevision: (task.previewRevision ?? 0) + 1 }
      : task));
  }

  function openFolder(task: DownloadTask) {
    setFolderError(undefined);
    void invoke("open_download_folder", { path: task.outputPath }).catch(() => setFolderError(task.id));
  }

  function addBatch() {
    const urls = [...new Set(batchInput.split(/\s+/).map((value) => value.trim()).filter(Boolean))];
    if (urls.length === 0) {
      setBatchError(t.batchEmpty);
      return;
    }
    const existing = new Set(queue.map((task) => task.url));
    const tasks: DownloadTask[] = [];
    let invalid = false;
    for (const raw of urls) {
      try {
        const url = parseDownloadUrl(raw);
        if (existing.has(url.href)) {
          invalid = true;
          continue;
        }
        existing.add(url.href);
        tasks.push({
          id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
          url: url.href,
          host: url.hostname,
          quality: mode === "video" ? quality : undefined,
          format,
        });
      } catch {
        invalid = true;
      }
    }
    if (queue.length + tasks.length > MAX_QUEUE_TASKS) {
      setBatchError(queueFull);
      return;
    }
    if (tasks.length > 0) {
      setQueue((current) => [...current, ...tasks]);
      setFilter("all");
    }
    setBatchError(invalid ? t.batchSomeInvalid : undefined);
    if (tasks.length === 0) return;
    setBatchInput("");
    if (!invalid) setBatchOpen(false);
  }

  return (
    <main aria-label={t.download} hidden={!active} className="min-h-0 flex-1 flex-col data-[active=true]:flex" data-active={active}>
      <div
        className="app-titlebar flex h-12 shrink-0 items-center gap-2 border-b px-3"
        onMouseDown={onStartWindowDrag}
        onDoubleClick={(event) => {
          if (!isTauri() || !(event.target instanceof Element) || event.target.closest("button")) return;
          void getCurrentWindow().toggleMaximize();
        }}
      >
        <SidebarTrigger aria-label={translations[language].toggleSidebar} />
        <h1 className="titlebar-drag flex-1 truncate text-sm font-medium">{t.download}</h1>
        <DownloadWindowControls language={language} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:px-6 sm:py-6">
          <div className="flex min-w-0 items-center gap-2">
            <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={addLink} noValidate>
              <div className="relative min-w-0 flex-1">
                <Globe2 aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input type="url" value={link} onChange={(event) => { setLink(event.target.value); setError(null); }}
                  aria-label={t.link} aria-invalid={!!error} aria-describedby={error ? "download-link-error" : undefined}
                  placeholder={t.pasteLink} spellCheck={false} autoComplete="off"
                  className="h-11 rounded-xl border-border bg-card pl-10 pr-12" />
                <Button type="button" variant="ghost" size="icon-sm" aria-label={t.paste} title={t.paste}
                  className="absolute top-1/2 right-1.5 size-8 -translate-y-1/2 rounded-lg text-muted-foreground"
                  disabled={!isTauri() && !navigator.clipboard?.readText}
                  onClick={pasteLink}>
                  <ClipboardPaste aria-hidden="true" />
                </Button>
              </div>
              <Button type="submit" variant="secondary" className="h-11 shrink-0 rounded-xl px-4" disabled={!link.trim()}>
                {t.add}
              </Button>
            </form>
            <Button type="button" variant="outline" className="h-11 shrink-0 rounded-xl px-3"
              onClick={() => { setBatchError(undefined); setBatchOpen(true); }}>
              <ListPlus aria-hidden="true" />{t.batch}
            </Button>
          </div>
          <DownloadSettings language={language} open={settingsOpen} onOpenChange={setSettingsOpen}
            onSaved={() => setQueue((tasks) => tasks.map((task) => (!task.status || task.status === "waiting" || task.status === "failed") && !task.submitted
              ? { ...task, previewResolved: false, previewRevision: (task.previewRevision ?? 0) + 1, heights: undefined } : task))} />
          <Sheet open={batchOpen} onOpenChange={(open) => { setBatchOpen(open); if (!open) setBatchError(undefined); }}>
            <SheetContent side="center" className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-2xl border">
              <SheetHeader className="shrink-0 px-4 py-3 pr-14 text-left">
                <SheetTitle>{t.batch}</SheetTitle>
                <SheetDescription>{t.batchDescription}</SheetDescription>
              </SheetHeader>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-2">
                <textarea id="batch-links" aria-label={t.link} value={batchInput} onChange={(event) => { setBatchInput(event.target.value); setBatchError(undefined); }}
                  placeholder={t.batchPlaceholder} rows={7} autoFocus
                  className="w-full resize-y rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" />
                {batchError && <p role="alert" className="text-sm text-destructive">{batchError}</p>}
              </div>
              <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t px-4 py-3">
                <SheetClose render={<Button variant="outline" type="button">{t.cancel}</Button>} />
                <Button type="button" onClick={addBatch}>{t.addBatch}</Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
          {error && <p id="download-link-error" role="alert" className="mt-2 text-sm text-destructive">{error === "queueFull" ? queueFull : t[error]}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex max-w-full flex-wrap items-center gap-2">
              <ToggleGroup aria-label={t.mediaType} value={[mode]} deselectable={false}
                onValueChange={([value]) => { if (value === "video" || value === "audio") setMode(value); }}
                spacing={0} className="rounded-xl border bg-muted/50 p-0.5">
                <ToggleGroupItem value="video" className="rounded-lg px-3"><FileVideo aria-hidden="true" />{t.video}</ToggleGroupItem>
                <ToggleGroupItem value="audio" className="rounded-lg px-3"><Music2 aria-hidden="true" />{t.audio}</ToggleGroupItem>
              </ToggleGroup>
              {mode === "video" && <OptionSelect
                label={t.quality}
                value={quality}
                options={[...qualityOptions]}
                labels={t.qualityOptions}
                onChange={(value) => changeDefaultQuality(value as QualityKey)}
              />}
              <OptionSelect label={t.format} value={format} options={mode === "video" ? ["MP4", "WebM", "MKV"] : ["MP3", "M4A", "Opus"]}
                onChange={(value) => { if (mode === "video") setVideoFormat(value); else setAudioFormat(value); }} />
            </div>
            <div aria-label={t.filter} className="flex w-max max-w-full flex-wrap items-center gap-1 rounded-xl bg-muted p-1" role="group">
              {filters.map((status) => {
                const count = status === "all" ? queue.length : queue.filter((task) => (task.status ?? "waiting") === status).length;
                const disabled = status !== "all" && count === 0;
                return (
                  <Button key={status} variant="ghost" size="sm" aria-pressed={activeFilter === status}
                    disabled={disabled}
                    onClick={() => { setFilter(status); setSelectedIds(new Set()); }}
                    className="rounded-lg px-2 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground">
                    {status === "all" ? t.all : t[status]}
                    <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{count}</span>
                  </Button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 border-t pt-4">
            {visibleTasks.length === 0 && (
              <p className="grid min-h-36 place-items-center text-sm text-muted-foreground">{t.empty}</p>
            )}
            {selectionMode && visibleTasks.length > 0 && (
              <div className="mb-2 flex items-center justify-between gap-2 px-2 text-sm">
                <label className="flex min-h-7 items-center gap-2">
                  <input type="checkbox" className="size-4 accent-primary" checked={allSelected}
                    ref={(input) => { if (input) input.indeterminate = selectedCount > 0 && !allSelected; }}
                    disabled={selectableTasks.length === 0}
                    onChange={(event) => toggleSelection(selectableTasks.map(({ id }) => id), event.target.checked)} />
                  {labels.selectAll}
                </label>
                <Button type="button" variant="destructive" size="sm" disabled={selectedCount === 0}
                  onClick={() => removeTasks(selectableTasks.filter(({ id }) => selectedIds.has(id)).map(({ id }) => id))}>
                  <Trash2 aria-hidden="true" />{labels.deleteSelected}{selectedCount > 0 && ` (${selectedCount})`}
                </Button>
              </div>
            )}
            <ul className="grid gap-2">
              {visibleTasks.map((task) => {
                const status = task.status ?? "waiting";
                const host = siteBadge(task.host);
                const resolution = status === "completed"
                  ? completedResolution(task.outputHeight)
                  : task.heights?.length ? effectiveQuality(task.quality, task.heights, task.selectedHeight) : undefined;
                const canChooseResolution = canChangeResolution(task) && Boolean(task.heights?.length);
                return (
                  <li key={task.id} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-2.5">
                    {selectionMode && (
                      <input type="checkbox" className="size-4 shrink-0 accent-primary disabled:opacity-50"
                        aria-label={`${labels.selectTask} · ${task.title ?? task.url}`}
                        checked={canRemoveTask(task) && selectedIds.has(task.id)} disabled={!canRemoveTask(task)}
                        onChange={(event) => toggleSelection([task.id], event.target.checked)} />
                    )}
                    <TaskThumbnail task={task} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" title={task.title ?? task.url}>{task.title ?? task.url}</p>
                      {task.outputPath && <p className="mt-1 truncate text-xs text-muted-foreground" title={task.outputPath}>{task.outputPath.split(/[\\/\\\\]/).pop()}</p>}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className={`rounded px-1.5 py-0.5 ${host.color}`}>{host.label}</span>
                        <span className={`rounded px-1.5 py-0.5 tabular-nums ${statusColors[status]}`}>
                          {t[status]}{status === "running" ? ` ${task.progress ?? 0}%` : ""}
                        </span>
                        {canChooseResolution && resolution ? (
                          <Select value={resolution} onValueChange={(value) => {
                            if (!value) return;
                            const selectedHeight = Number(value.slice(0, -1));
                            setQueue((current) => current.map((item) => {
                              if (item.id !== task.id || item.submitted || !item.heights?.includes(selectedHeight)
                                || (item.status && item.status !== "waiting" && item.status !== "failed")) return item;
                              return { ...item, selectedHeight };
                            }));
                          }}>
                            <SelectTrigger aria-label={`${t.quality} · ${task.title ?? task.url}`} className="h-6 min-w-16 rounded-md px-1.5 text-xs tabular-nums">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {task.heights?.map((height) => <SelectItem key={height} value={`${height}p`}>{height}p</SelectItem>)}
                            </SelectContent>
                          </Select>
                        ) : resolution && <span className={queueBadgeClass}>{resolution}</span>}
                        {isTauri() && task.quality && !resolution && canRemoveTask(task) && (status === "waiting" || status === "failed") && (
                          task.previewResolved ? (
                            <Button type="button" variant="ghost" size="xs" className="rounded-md px-1.5"
                              title={task.previewNeedsAuth ? labels.qualityNeedsAuth : labels.qualityUnavailable}
                              onClick={() => task.previewNeedsAuth ? setSettingsOpen(true) : retryQuality(task.id)}>
                              {task.previewNeedsAuth ? labels.qualityNeedsAuth : labels.retryQuality}
                            </Button>
                          ) : <span role="status">{labels.checkingQuality}</span>
                        )}
                        <span className={queueBadgeClass}>{task.format}</span>
                      </div>
                      {cancelError === task.id && task.submitted && <p role="alert" className="mt-2 text-xs text-destructive">{cancelErrorText}</p>}
                      {folderError === task.id && <p role="alert" className="mt-2 text-xs text-destructive">{labels.folderError}</p>}
                      {task.status === "failed" && <p className="mt-2 text-xs text-destructive">
                        {downloadError(task.error ?? "download_failed")}
                      </p>}
                    </div>
                    {status === "completed" && task.outputPath && isTauri() && (
                      <Button type="button" variant="ghost" size="icon-sm" title={labels.folder} aria-label={labels.folder}
                        onClick={() => openFolder(task)}>
                        <FolderOpen aria-hidden="true" />
                      </Button>
                    )}
                    {task.submitted && isTauri() && (
                      <Button type="button" variant="ghost" size="icon-sm" title={labels.cancelDownload}
                        aria-label={labels.cancelDownload} disabled={cancelling.has(task.id)} onClick={() => void cancelTask(task.id)}>
                        <Ban aria-hidden="true" />
                      </Button>
                    )}
                    {canRemoveTask(task) && (
                      <Button type="button" variant="ghost" size="icon-sm"
                        title={status === "completed" ? labels.close : labels.remove}
                        aria-label={status === "completed" ? labels.close : labels.remove}
                        onClick={() => removeTasks([task.id])}>
                        {status === "completed" ? <X aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
      <footer className="shrink-0 border-t bg-background">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
          <Button disabled={!isTauri() || downloading || !runnable} title={!isTauri() ? t.unavailable : undefined}
            onClick={() => { setFilter("all"); setSelectionMode(false); setSelectedIds(new Set()); void onStartDownloads(); }} className="h-11 flex-1 basis-36 rounded-xl bg-blue-700 text-white dark:bg-blue-600 disabled:opacity-60">
            <Play aria-hidden="true" />{downloading ? t.running : t.start}<span className="ml-1 rounded-full bg-white/20 px-2 text-xs tabular-nums">{runnable}</span>
          </Button>
          <Button type="button" variant={selectionMode ? "secondary" : "outline"} className="h-11 rounded-xl"
            aria-pressed={selectionMode} disabled={!queue.length && !selectionMode} onClick={toggleSelectionMode}>
            <ListChecks aria-hidden="true" />{selectionMode ? labels.exitSelection : labels.select}
          </Button>
          <Button type="button" variant="outline" className="size-11 shrink-0 rounded-xl"
            aria-label={labels.settings} title={labels.settings} onClick={() => setSettingsOpen(true)}>
            <Settings2 aria-hidden="true" />
          </Button>
        </div>
      </footer>
    </main>
  );
}
