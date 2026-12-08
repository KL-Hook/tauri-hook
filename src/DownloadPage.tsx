import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import {
  Clock3, Copy, FileVideo, Globe2, Music2, Play, Trash2, Maximize2, Minus, X, ClipboardPaste, ListPlus,
} from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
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
};
const filters = ["all", "waiting", "running", "completed", "failed"] as const;
type QualityKey = "best" | "4320p" | "2160p" | "1440p" | "1080p" | "720p" | "480p" | "360p";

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

export function DownloadPage({ language, active, queue, setQueue, onStartWindowDrag }: {
  language: LanguageCode;
  active: boolean;
  queue: DownloadTask[];
  setQueue: React.Dispatch<React.SetStateAction<DownloadTask[]>>;
  onStartWindowDrag: (event: MouseEvent<HTMLElement>) => void;
}) {
  const t = getDownloadMessages(language);
  const [link, setLink] = useState("");
  const [mode, setMode] = useState<"video" | "audio">("video");
  const [quality, setQuality] = useState<QualityKey>("1080p");
  const [videoFormat, setVideoFormat] = useState("MP4");
  const [audioFormat, setAudioFormat] = useState("MP3");
  const [filter, setFilter] = useState<(typeof filters)[number]>("all");
  const [error, setError] = useState<"invalidLink" | "duplicateLink" | "clipboardUnavailable" | null>(null);
  const [copied, setCopied] = useState<string>();
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchInput, setBatchInput] = useState("");
  const [batchError, setBatchError] = useState<string>();
  const visibleTasks = filter === "all" || filter === "waiting" ? queue : [];
  const format = mode === "video" ? videoFormat : audioFormat;

  function addLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let url: URL;
    try {
      url = new URL(link.trim());
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error();
    } catch {
      setError("invalidLink");
      return;
    }
    if (queue.some((task) => task.url === url.href)) {
      setError("duplicateLink");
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

  function pasteLink() {
    void navigator.clipboard.readText().then((value) => {
      if (!value.trim()) return;
      setLink(value.trim());
      setError(null);
    }).catch(() => setError("clipboardUnavailable"));
  }

  function addBatch() {
    const urls = [...new Set(batchInput.split(/[\s,;]+/).map((value) => value.trim()).filter(Boolean))];
    if (urls.length === 0) {
      setBatchError(t.batchEmpty);
      return;
    }
    const existing = new Set(queue.map((task) => task.url));
    const tasks: DownloadTask[] = [];
    let invalid = false;
    for (const raw of urls) {
      try {
        const url = new URL(raw);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || existing.has(url.href)) {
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
                  disabled={!navigator.clipboard?.readText}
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
          {error && <p id="download-link-error" role="alert" className="mt-2 text-sm text-destructive">{error === "clipboardUnavailable" ? t.clipboardUnavailable : t[error]}</p>}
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
                options={["best", "4320p", "2160p", "1440p", "1080p", "720p", "480p", "360p"]}
                labels={t.qualityOptions}
                onChange={(value) => setQuality(value as QualityKey)}
              />}
              <OptionSelect label={t.format} value={format} options={mode === "video" ? ["MP4", "WebM", "MKV"] : ["MP3", "M4A", "Opus"]}
                onChange={(value) => { if (mode === "video") setVideoFormat(value); else setAudioFormat(value); }} />
            </div>
            <div aria-label={t.filter} className="flex w-max max-w-full flex-wrap items-center gap-1 rounded-xl bg-muted p-1" role="group">
              {filters.map((status) => {
                const count = status === "all" || status === "waiting" ? queue.length : 0;
                const disabled = status !== "all" && count === 0;
                return (
                  <Button key={status} variant="ghost" size="sm" aria-pressed={filter === status}
                    disabled={disabled}
                    onClick={() => setFilter(status)}
                    className="rounded-lg px-2 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground">
                    {t[status]}
                    <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{count}</span>
                  </Button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 border-t pt-4">
            {visibleTasks.length === 0 ? (
              <p className="grid min-h-36 place-items-center text-sm text-muted-foreground">{t.empty}</p>
            ) : (
              <ul className="space-y-2">
                {visibleTasks.map((task) => (
                  <li key={task.id} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-2.5">
                    <div className="grid h-16 w-24 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                      {task.quality ? <FileVideo aria-hidden="true" className="size-6" /> : <Music2 aria-hidden="true" className="size-6" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" title={task.url}>{task.url}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        {[task.host, t.waiting, task.quality === "best" ? t.qualityOptions.best : task.quality, task.format].filter(Boolean).map((tag, index) => (
                          <span key={index} className="rounded bg-muted px-1.5 py-0.5">{tag}</span>
                        ))}
                      </div>
                    </div>
                    {navigator.clipboard && <Button variant="ghost" size="icon-sm" title={copied === task.url ? t.copied : t.copyLink}
                      aria-label={copied === task.url ? t.copied : t.copyLink}
                      onClick={() => { void navigator.clipboard.writeText(task.url).then(() => setCopied(task.url)).catch(() => setCopied(undefined)); }}>
                      <Copy aria-hidden="true" />
                    </Button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
      <footer className="shrink-0 border-t bg-background">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
          <Button disabled title={t.unavailable} className="h-11 flex-1 basis-36 rounded-xl bg-blue-700 text-white dark:bg-blue-600 disabled:opacity-60">
            <Play aria-hidden="true" />{t.start}<span className="ml-1 rounded-full bg-white/20 px-2 text-xs tabular-nums">{queue.length}</span>
          </Button>
          <Button variant="outline" className="h-11 rounded-xl" disabled title={t.unavailable}><Clock3 aria-hidden="true" />{t.schedule}</Button>
          <Button variant="outline" className="size-11 rounded-xl" aria-label={t.clear} title={t.clear} disabled={!queue.length}
            onClick={() => { setQueue([]); setCopied(undefined); }}><Trash2 aria-hidden="true" /></Button>
        </div>
      </footer>
    </main>
  );
}
