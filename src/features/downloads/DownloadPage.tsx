import { useCallback, useEffect, useMemo, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { FolderOpen, LoaderCircle, Play, Settings2 } from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { getDownloadMessages, type LanguageCode } from "@/lib/i18n";
import { BatchLinksDialog } from "./BatchLinksDialog";
import { DownloadComposer, type MediaType } from "./DownloadComposer";
import { DownloadQueue } from "./DownloadQueue";
import { DownloadSettings } from "./DownloadSettings";
import { downloadLabels } from "./messages";
import { canChangeResolution, canRemoveTask, createTask, isRunnable, MAX_QUEUE_TASKS, parseDownloadUrl, taskStatus, type DownloadTask, type QualityKey, type QueueFilter } from "./queue";
import { TaskCard } from "./TaskCard";

type DownloadPageProps = {
  language: LanguageCode;
  active: boolean;
  queue: DownloadTask[];
  setQueue: Dispatch<SetStateAction<DownloadTask[]>>;
  downloading: boolean;
  onStartDownloads: () => Promise<void>;
};

type LinkError = "invalidLink" | "duplicateLink" | "clipboardUnavailable" | "queueFull";

function withoutId(current: Set<string>, id: string) {
  if (!current.has(id)) return current;
  const next = new Set(current);
  next.delete(id);
  return next;
}

export function DownloadPage({ language, active, queue, setQueue, downloading, onStartDownloads }: DownloadPageProps) {
  const native = isTauri();
  const t = useMemo(() => getDownloadMessages(language), [language]);
  const labels = useMemo(() => downloadLabels(language), [language]);
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<LinkError>();
  const [mode, setMode] = useState<MediaType>("video");
  const [quality, setQuality] = useState<QualityKey>("1080p");
  const [videoFormat, setVideoFormat] = useState("MP4");
  const [audioFormat, setAudioFormat] = useState("MP3");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [cancelling, setCancelling] = useState<Set<string>>(() => new Set());
  const [cancelError, setCancelError] = useState<string>();
  const [folderError, setFolderError] = useState<string>();
  const [directoryError, setDirectoryError] = useState(false);
  const [openingDirectory, setOpeningDirectory] = useState(false);
  const format = mode === "video" ? videoFormat : audioFormat;

  const { counts, visibleTasks, runnable } = useMemo(() => {
    const counts: Record<QueueFilter, number> = { all: queue.length, waiting: 0, running: 0, completed: 0, failed: 0, cancelled: 0 };
    const visibleTasks = [];
    let runnable = 0;
    for (const task of queue) {
      const status = taskStatus(task);
      counts[status]++;
      if (filter === "all" || filter === status) visibleTasks.push(task);
      if (isRunnable(task)) runnable++;
    }
    return { counts, visibleTasks, runnable };
  }, [queue, filter]);
  const selectable = selecting ? visibleTasks.filter(canRemoveTask) : [];
  const visibleSelectedIds = selectable.filter(({ id }) => selectedIds.has(id)).map(({ id }) => id);

  useEffect(() => {
    if (!downloading) setCancelling((current) => current.size ? new Set() : current);
  }, [downloading]);

  function changeFilter(next: QueueFilter) {
    setFilter(next);
    setSelectedIds(new Set());
  }

  function addLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let url: URL;
    try {
      url = parseDownloadUrl(link);
    } catch {
      setLinkError("invalidLink");
      return;
    }
    if (queue.some((task) => task.url === url.href)) {
      setLinkError("duplicateLink");
      return;
    }
    if (queue.length >= MAX_QUEUE_TASKS) {
      setLinkError("queueFull");
      return;
    }
    enqueue([url]);
    setLink("");
  }

  function enqueue(urls: URL[]) {
    const tasks = urls.map((url) => createTask(url, format, mode === "video" ? quality : undefined));
    setQueue((current) => [...current, ...tasks]);
    setLinkError(undefined);
    changeFilter("all");
  }

  async function pasteLink() {
    try {
      const value = native ? await invoke<string>("paste_download_link") : await navigator.clipboard.readText();
      if (!value.trim()) return false;
      setLink(value.trim());
      setLinkError(undefined);
      return true;
    } catch {
      setLinkError("clipboardUnavailable");
      return false;
    }
  }

  function changeQuality(value: QualityKey) {
    // Presets apply to links added from this point on; each queued task keeps its own choice.
    setQuality(value);
  }

  const selectTask = useCallback((id: string, checked: boolean) => {
    setSelectedIds((current) => checked ? new Set(current).add(id) : withoutId(current, id));
  }, []);

  const removeTasks = useCallback((ids: string[]) => {
    const removing = new Set(ids);
    setQueue((current) => current.filter((task) => !removing.has(task.id) || !canRemoveTask(task)));
    setSelectedIds((current) => new Set([...current].filter((id) => !removing.has(id))));
    setFolderError((current) => current && removing.has(current) ? undefined : current);
  }, [setQueue]);
  const removeTask = useCallback((id: string) => removeTasks([id]), [removeTasks]);

  const changeResolution = useCallback((id: string, height: number | undefined) => {
    setQueue((current) => current.map((task) => task.id === id && canChangeResolution(task) && (height === undefined || task.heights?.includes(height))
      ? { ...task, selectedHeight: height } : task));
  }, [setQueue]);

  const retryPreview = useCallback((id: string) => {
    setQueue((current) => current.map((task) => task.id === id && canChangeResolution(task)
      ? { ...task, previewResolved: false, previewRevision: (task.previewRevision ?? 0) + 1 } : task));
  }, [setQueue]);

  const openAuth = useCallback(() => setSettingsOpen(true), []);
  const openFolder = useCallback((task: DownloadTask) => {
    if (!task.outputPath) return;
    setFolderError(undefined);
    void invoke("open_download_folder", { path: task.outputPath }).catch(() => setFolderError(task.id));
  }, []);

  const cancelTask = useCallback(async (id: string) => {
    setCancelError(undefined);
    setCancelling((current) => new Set(current).add(id));
    try {
      if (await invoke<boolean>("cancel_download", { id })) return;
      setCancelError(id);
    } catch {
      setCancelError(id);
    }
    setCancelling((current) => withoutId(current, id));
  }, []);

  async function openDirectory() {
    setDirectoryError(false);
    setOpeningDirectory(true);
    try {
      await invoke("open_download_directory");
    } catch {
      setDirectoryError(true);
    } finally {
      setOpeningDirectory(false);
    }
  }

  return (
    <main aria-label={t.download} hidden={!active} className="@container min-h-0 min-w-0 flex-1 flex-col data-[active=true]:flex" data-active={active}>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl space-y-4 px-3 py-3 @lg:space-y-5 @lg:px-6 @lg:py-5">
          <DownloadComposer t={t} workspace={labels.workspace} link={link} error={linkError === "queueFull" ? labels.queueFull : linkError && t[linkError]}
            canPaste={native || Boolean(navigator.clipboard?.readText)} mode={mode} quality={quality} format={format}
            onLinkChange={(value) => { setLink(value); setLinkError(undefined); }} onSubmit={addLink} onPaste={pasteLink}
            onBatch={() => setBatchOpen(true)} onModeChange={setMode} onQualityChange={changeQuality}
            onFormatChange={mode === "video" ? setVideoFormat : setAudioFormat} />
          <DownloadQueue t={t} labels={labels} counts={counts} filter={filter} selecting={selecting}
            selectable={selectable} selectedIds={visibleSelectedIds} hasTasks={queue.length > 0} native={native}
            onAddTask={() => document.getElementById("download-link")?.focus()} onShowAll={() => changeFilter("all")} onFilter={changeFilter}
            onToggleSelection={() => { setSelecting(!selecting); setSelectedIds(new Set()); }}
            onSelectAll={(checked) => setSelectedIds(new Set(checked ? selectable.map(({ id }) => id) : []))}
            onRemoveSelected={() => removeTasks(visibleSelectedIds)}>
            {visibleTasks.map((task) => (
              <TaskCard key={task.id} task={task} t={t} labels={labels} native={native}
                selecting={selecting} selected={selectedIds.has(task.id)} cancelling={Boolean(task.submitted && cancelling.has(task.id))}
                actionError={task.submitted && cancelError === task.id ? labels.cancelErrorText : folderError === task.id ? labels.folderError : undefined}
                onSelect={selectTask} onResolution={changeResolution} onRetryPreview={retryPreview}
                onAuth={openAuth} onOpenFolder={openFolder} onCancel={cancelTask} onRemove={removeTask} />
            ))}
          </DownloadQueue>
        </div>
      </div>
      <footer className="shrink-0 border-t bg-background">
        <div className="mx-auto w-full max-w-5xl px-3 py-2.5 @lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button type="button" variant="ghost" size="sm" aria-label={labels.directory.open} title={native ? labels.directory.open : t.unavailable}
                disabled={!native || openingDirectory} onClick={() => void openDirectory()}>
                <FolderOpen aria-hidden="true" />
                <span className="hidden @md:inline">{labels.directory.name}</span>
              </Button>
              <Button type="button" variant="ghost" size="sm" aria-label={labels.settings} title={native ? labels.settings : t.unavailable}
                disabled={!native} onClick={openAuth}>
                <Settings2 aria-hidden="true" />
                <span className="hidden @2xl:inline">{labels.settings}</span>
              </Button>
            </div>
            <Button type="button" className="h-9" disabled={!native || downloading || !runnable} title={!native ? t.unavailable : undefined}
              onClick={() => {
                changeFilter("all");
                setSelecting(false);
                setCancelError(undefined);
                setCancelling(new Set());
                void onStartDownloads();
              }}>
              {downloading ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
              {downloading ? t.running : t.start}
              {!downloading && runnable > 0 && <span className="rounded bg-primary-foreground/10 px-1.5 text-xs tabular-nums">{runnable}</span>}
            </Button>
          </div>
          {directoryError && <p role="alert" className="mt-1 text-xs text-destructive">{labels.directory.failed}</p>}
        </div>
      </footer>
      <BatchLinksDialog open={active && batchOpen} onOpenChange={setBatchOpen} t={t} queue={queue}
        queueFull={labels.queueFull} onAdd={enqueue} />
      <DownloadSettings language={language} open={active && settingsOpen} onOpenChange={setSettingsOpen}
        onSaved={() => setQueue((current) => current.map((task) => isRunnable(task)
          ? { ...task, previewResolved: false, previewRevision: (task.previewRevision ?? 0) + 1, heights: undefined } : task))} />
    </main>
  );
}
