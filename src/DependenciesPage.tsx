import { Channel as IpcChannel, invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Film, RefreshCw, Terminal } from "lucide-react";
import type { LanguageCode } from "@/lib/i18n";

const messages = {
  en: { engine: "Video download engine", media: "Processes and merges media files", pending: "Not checked", checking: "Checking…", missing: "Not bundled", unavailable: "Unavailable", install: "Download and switch", update: "Update", select: "Use", selected: "In use", checkUpdate: "Check for updates", latest: "Up to date", updateAvailable: "Available", checkFailed: "Could not check for updates", busy: "Working…", downloading: "Downloading stable release", verifying: "Verifying download…", retry: "Retry", error: "yt-dlp operation failed", notInstalled: "Not installed", versions: { bundled: "Bundled", stable: "Stable" } },
  "zh-Hans": { engine: "视频下载引擎", media: "用于处理和合并媒体文件", pending: "未检测", checking: "检测中…", missing: "未随包附带", unavailable: "不可用", install: "下载并切换", update: "更新", select: "使用", selected: "使用中", checkUpdate: "检测更新", latest: "已是最新版", updateAvailable: "可更新至", checkFailed: "检测更新失败", busy: "处理中…", downloading: "正在下载稳定版", verifying: "正在校验下载文件…", retry: "重试", error: "yt-dlp 操作失败", notInstalled: "未安装", versions: { bundled: "内置版", stable: "稳定版" } },
  "zh-Hant": { engine: "影片下載引擎", media: "用於處理和合併媒體檔案", pending: "未偵測", checking: "偵測中…", missing: "未隨套件附帶", unavailable: "無法使用", install: "下載並切換", update: "更新", select: "使用", selected: "使用中", checkUpdate: "檢查更新", latest: "已是最新版", updateAvailable: "可更新至", checkFailed: "檢查更新失敗", busy: "處理中…", downloading: "正在下載穩定版", verifying: "正在驗證下載檔案…", retry: "重試", error: "yt-dlp 操作失敗", notInstalled: "未安裝", versions: { bundled: "內建版", stable: "穩定版" } },
};

type BundledStatus = { status: "checking" | "missing" | "unavailable" } | { status: "ready"; version: string };

type InstallProgress = { phase: "downloading"; percent: number } | { phase: "downloading_unknown" | "verifying" | "extracting" };

type Channel = "bundled" | "stable";
type YtdlpStatus = Record<Channel, BundledStatus> & { selected: Channel };

type Dependency = "ytdlp" | "ffmpeg";
type Source = "managed" | "bundled" | "system";
type BinaryStatus =
  | { status: "missing" }
  | { status: "unavailable"; path: string }
  | { status: "ready"; path: string; version: string };
type SystemStatus = { source: Source; system: BinaryStatus; managed?: BinaryStatus; bundled?: BinaryStatus };

const ffmpegMessages = {
  en: { bundled: "Bundled", managed: "App managed", downloading: "Downloading FFmpeg", extracting: "Extracting and checking FFmpeg…", error: "FFmpeg installation failed", networkHint: "Check the proxy in Settings → Network, then retry." },
  "zh-Hans": { bundled: "内置版", managed: "应用管理版", downloading: "正在下载 FFmpeg", extracting: "正在解压并检测 FFmpeg…", error: "FFmpeg 安装失败", networkHint: "请检查「设置 → 网络连接」中的代理设置，再重试。" },
  "zh-Hant": { bundled: "內建版", managed: "應用程式管理版", downloading: "正在下載 FFmpeg", extracting: "正在解壓縮並偵測 FFmpeg…", error: "FFmpeg 安裝失敗", networkHint: "請檢查「設定 → 網路連線」中的代理設定，再重試。" },
};

const systemMessages = {
  en: { refresh: "Refresh dependency status", name: "System", use: "Use", disable: "Off", missing: "Not found", unavailable: "Unavailable", failed: "Could not check or switch the source" },
  "zh-Hans": { refresh: "刷新依赖状态", name: "系统版", use: "使用", disable: "关闭", missing: "未找到", unavailable: "不可用", failed: "检测或切换来源失败" },
  "zh-Hant": { refresh: "重新整理依賴狀態", name: "系統版", use: "使用", disable: "關閉", missing: "找不到", unavailable: "無法使用", failed: "偵測或切換來源失敗" },
};

export function DependenciesPage({ language, active }: { language: LanguageCode; active: boolean }) {
  const locale = language === "zh-Hans" || language === "zh-Hant" ? language : "en";
  const t = messages[locale];
  const sys = systemMessages[locale];
  const ff = ffmpegMessages[locale];
  const [ffmpegBusy, setFfmpegBusy] = useState(false);
  const [ffmpegProgress, setFfmpegProgress] = useState<InstallProgress>();
  const [ffmpegError, setFfmpegError] = useState<string>();
  const native = isTauri();
  const [sources, setSources] = useState<Partial<Record<Dependency, SystemStatus>>>({});
  const [sourceError, setSourceError] = useState<Partial<Record<Dependency, boolean>>>({});
  const [sourceBusy, setSourceBusy] = useState(false);
  useEffect(() => {
    if (!native) return;
    let active = true;
    for (const dependency of ["ytdlp", "ffmpeg"] as const) {
      void invoke<SystemStatus>("get_dependency_source", { dependency }).then((status) => {
        if (active) setSources((previous) => ({ ...previous, [dependency]: status }));
      }).catch(() => {
        if (active) setSourceError((previous) => ({ ...previous, [dependency]: true }));
      });
    }
    return () => { active = false; };
  }, [native]);

  async function refreshSource(dependency: Dependency, source?: Source) {
    setSourceBusy(true);
    setSourceError((previous) => ({ ...previous, [dependency]: false }));
    try {
      const status = await invoke<SystemStatus>(source ? "set_dependency_source" : "get_dependency_source", { dependency, source });
      setSources((previous) => ({ ...previous, [dependency]: status }));
    } catch {
      setSourceError((previous) => ({ ...previous, [dependency]: true }));
      if (source === "system") {
        try {
          const status = await invoke<SystemStatus>("get_dependency_source", { dependency });
          setSources((previous) => ({ ...previous, [dependency]: status }));
        } catch { /* Keep the previous result while showing the error. */ }
      }
    } finally {
      setSourceBusy(false);
    }
  }

  const [snapshot, setSnapshot] = useState<YtdlpStatus>();
  const [operation, setOperation] = useState<Channel>();
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [latestVersion, setLatestVersion] = useState<string>();
  const [updateError, setUpdateError] = useState<string>();
  const [refreshing, setRefreshing] = useState<Dependency>();
  const [progress, setProgress] = useState<InstallProgress>();
  const [installFailed, setInstallFailed] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!native) return;
    let active = true;
    void invoke<YtdlpStatus>("get_ytdlp_status").then((status) => {
      if (active) setSnapshot(status);
    }).catch((reason: unknown) => {
      if (active) setError(typeof reason === "string" ? reason : "");
    });
    return () => { active = false; };
  }, [native]);

  async function refreshDependency(dependency: Dependency) {
    setRefreshing(dependency);
    const refresh = refreshSource(dependency);
    try {
      if (dependency === "ytdlp") {
        setError(undefined);
        setSnapshot(await invoke<YtdlpStatus>("get_ytdlp_status"));
      }
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "");
    } finally {
      await refresh;
      setRefreshing(undefined);
    }
  }

  async function checkUpdate() {
    setCheckingUpdate(true);
    setUpdateError(undefined);
    setLatestVersion(undefined);
    try {
      setLatestVersion(await invoke<string>("check_ytdlp_stable_update"));
    } catch (reason) {
      setUpdateError(typeof reason === "string" ? reason : "");
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function run(command: "install_ytdlp_stable" | "set_ytdlp_channel", selected?: Channel) {
    setOperation(selected ?? "stable");
    setError(undefined);
    try {
      if (command === "install_ytdlp_stable") {
        setInstallFailed(false);
        const channel = new IpcChannel<InstallProgress>(setProgress);
        try {
          const status = await invoke<YtdlpStatus>(command, { progress: channel });
          setSnapshot(status);
          if (status.stable.status === "ready") {
            setLatestVersion(status.stable.version);
            setUpdateError(undefined);
          }
        } finally {
          channel.onmessage = () => {};
        }
      } else {
        setSnapshot(await invoke<YtdlpStatus>(command, { selected }));
      }
      if (sources.ytdlp?.source !== "managed") {
        const status = await invoke<SystemStatus>("set_dependency_source", { dependency: "ytdlp", source: "managed" });
        setSources((previous) => ({ ...previous, ytdlp: status }));
      }
    } catch (error) {
      if (command === "install_ytdlp_stable") setInstallFailed(true);
      setError(typeof error === "string" ? error : "");
    } finally {
      setProgress(undefined);
      setOperation(undefined);
    }
  }

  function label(channel: Channel) {
    const status = snapshot?.[channel];
    if (!status) return !native ? t.pending : error !== undefined ? t.unavailable : t.checking;
    if (status.status === "ready") return status.version;
    if (channel === "stable" && status.status === "missing") return t.notInstalled;
    return t[status.status];
  }

  async function installFfmpeg() {
    setFfmpegBusy(true);
    setFfmpegError(undefined);
    const progress = new IpcChannel<InstallProgress>(setFfmpegProgress);
    try {
      const status = await invoke<SystemStatus>("install_ffmpeg", { progress });
      setSources((previous) => ({ ...previous, ffmpeg: status }));
    } catch (reason) {
      setFfmpegError(typeof reason === "string" ? reason : ff.error);
    } finally {
      progress.onmessage = () => {};
      setFfmpegProgress(undefined);
      setFfmpegBusy(false);
    }
  }

  function progressRow(progress: InstallProgress | undefined, downloading: string) {
    if (progress?.phase === "downloading" || progress?.phase === "downloading_unknown") {
      const percent = progress.phase === "downloading" ? progress.percent : undefined;
      return <div className="space-y-1 text-xs text-muted-foreground">
        <div className="flex justify-between gap-2">
          <span>{downloading}</span>
          {percent !== undefined && <span className="tabular-nums">{percent}%</span>}
        </div>
        <progress aria-label={downloading} value={percent} max={100} className="block h-2 w-full accent-primary" />
      </div>;
    }
    return <div role="status" className="text-xs text-muted-foreground">
      {progress?.phase === "extracting" ? ff.extracting : progress?.phase === "verifying" ? t.verifying : t.busy}
    </div>;
  }

  const locked = Boolean(operation || checkingUpdate || refreshing || sourceBusy || ffmpegBusy);
  const stable = snapshot?.stable;
  const bundledYtdlp = snapshot?.bundled.status;
  const ytdlpChannels: Channel[] = bundledYtdlp === "ready" || bundledYtdlp === "unavailable"
    ? ["bundled", "stable"]
    : ["stable"];
  const upToDate = stable?.status === "ready" && stable.version === latestVersion;
  const rowClass = "grid gap-2 px-2 py-3";
  const rowHeaderClass = "flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-2";
  const actionsClass = "ml-auto flex flex-wrap items-center justify-end gap-2";
  const inUse = <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-foreground">{t.selected}</span>;
  const dependencies = [
    { id: "ytdlp", name: "yt-dlp", description: t.engine, icon: Terminal, color: "bg-orange-600" },
    { id: "ffmpeg", name: "FFmpeg", description: t.media, icon: Film, color: "bg-emerald-700" },
  ] as const;

  return (
    <main hidden={!active} className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
      <div className="mx-auto grid max-w-7xl gap-4">
        {dependencies.map(({ id, name, description, icon: Icon, color }) => {
          const current = sources[id];
          const system = current?.system;
          const managed = current?.managed;
          const bundled = current?.bundled;
          const selectedSystem = current?.source === "system";
          const systemLabel = !system ? (native && !sourceError[id] ? t.checking : t.pending)
            : system.status === "ready" ? system.version : sys[system.status];
          const managedLabel = !managed ? (native && !sourceError[id] ? t.checking : t.pending)
            : managed.status === "ready" ? managed.version : managed.status === "missing" ? t.notInstalled : t.unavailable;
          const activeVersion = selectedSystem ? systemLabel : id === "ytdlp" ? label(snapshot?.selected ?? "bundled") : current?.source === "bundled" && bundled?.status === "ready" ? bundled.version : managedLabel;
          return (
            <section key={name} aria-label={name} className="rounded-2xl border bg-card p-4 text-card-foreground">
              <header className="flex items-center gap-3 border-b pb-3">
                <span className={`grid size-11 shrink-0 place-items-center rounded-xl text-white ${color}`}>
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold">{name}</h2>
                    <span className="rounded-lg bg-muted px-2 py-0.5 text-xs text-muted-foreground">{activeVersion}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
                </div>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="ml-auto self-start text-muted-foreground"
                  aria-label={sys.refresh}
                  title={sys.refresh}
                  disabled={!native || locked}
                  onClick={() => void refreshDependency(id)}
                >
                  <RefreshCw aria-hidden="true" className={refreshing === id ? "motion-safe:animate-spin" : undefined} />
                </Button>
              </header>
              <ul className="divide-y divide-border/70">
                {id === "ytdlp" && ytdlpChannels.map((channel) => {
                  const ready = snapshot?.[channel].status === "ready";
                  const selected = ready && !selectedSystem && snapshot?.selected === channel;
                  return (
                    <li key={channel} className={rowClass}>
                      <div className={rowHeaderClass}>
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-medium">{t.versions[channel]}</span>
                          <span className="text-xs tabular-nums text-muted-foreground">{label(channel)}</span>
                          {selected && inUse}
                        </div>
                        <div className={actionsClass}>
                          {ready && !selected && (
                            <Button size="sm" variant="outline" disabled={locked} onClick={() => void run("set_ytdlp_channel", channel)}>{t.select}</Button>
                          )}
                          {channel === "stable" && native && (
                            <>
                              {ready && (
                                <Button size="sm" variant="ghost" disabled={locked} onClick={() => void checkUpdate()}>
                                  {checkingUpdate ? t.checking : t.checkUpdate}
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant={upToDate ? "secondary" : "default"}
                                disabled={locked || upToDate || (ready && !latestVersion) || (!snapshot && error === undefined)}
                                onClick={() => void run("install_ytdlp_stable")}
                              >
                                {upToDate ? t.update : installFailed ? t.retry : ready ? t.update : t.install}
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                      {channel === "stable" && ready && latestVersion && (
                        <div role="status" className="text-xs tabular-nums text-muted-foreground">
                          {upToDate ? t.latest : `${t.updateAvailable} ${latestVersion}`}
                        </div>
                      )}
                      {channel === "stable" && updateError !== undefined && (
                        <div role="alert" className="break-words text-xs text-destructive">
                          {t.checkFailed}{updateError && ` · ${updateError}`}
                        </div>
                      )}
                      {operation === channel && (channel === "stable" ? progressRow(progress, t.downloading) : (
                        <div role="status" className="text-xs text-muted-foreground">{t.busy}</div>
                      ))}
                    </li>
                  );
                })}
                {id === "ffmpeg" && bundled?.status === "ready" && (
                  <li className={rowClass}>
                    <div className={rowHeaderClass}>
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium">{ff.bundled}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{bundled.version}</span>
                        {current?.source === "bundled" && inUse}
                      </div>
                      {current?.source !== "bundled" && (
                        <Button className="ml-auto" size="sm" variant="outline" disabled={locked} onClick={() => void refreshSource(id, "bundled")}>{t.select}</Button>
                      )}
                    </div>
                  </li>
                )}
                {id === "ffmpeg" && (
                  <li className={rowClass}>
                    <div className={rowHeaderClass}>
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium">{ff.managed}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{managedLabel}</span>
                        {managed?.status === "ready" && current?.source === "managed" && inUse}
                      </div>
                      <div className={actionsClass}>
                        {managed?.status === "ready" && current?.source !== "managed" ? (
                          <Button size="sm" variant="outline" disabled={locked} onClick={() => void refreshSource(id, "managed")}>{t.select}</Button>
                        ) : (
                          <Button size="sm" disabled={!native || locked || (!current && !sourceError[id])} onClick={() => void installFfmpeg()}>
                            {ffmpegError ? t.retry : managed?.status === "ready" ? t.update : t.install}
                          </Button>
                        )}
                      </div>
                    </div>
                    {ffmpegBusy && progressRow(ffmpegProgress, ff.downloading)}
                    {ffmpegError && (
                      <div role="alert" className="break-words text-xs text-destructive">
                        {ff.error} · {ffmpegError}
                        {ffmpegError.startsWith("GitHub") && <p className="mt-1 text-muted-foreground">{ff.networkHint}</p>}
                      </div>
                    )}
                  </li>
                )}
                <li className={rowClass}>
                  <div className={rowHeaderClass}>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">{sys.name}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">{systemLabel}</span>
                      {selectedSystem && system?.status === "ready" && inUse}
                    </div>
                    {system?.status === "ready" && current?.source !== "system" && !selectedSystem && (
                      <Button className="ml-auto" size="sm" variant="outline" disabled={locked} onClick={() => void refreshSource(id, "system")}>{sys.use}</Button>
                    )}
                  </div>
                  {system?.status === "ready" && <p className="break-all text-xs text-muted-foreground">{system.path}</p>}
                  {sourceError[id] && <p role="alert" className="text-xs text-destructive">{sys.failed}</p>}
                </li>
                {id === "ytdlp" && error !== undefined && (
                  <li role="alert" className="break-words p-2 text-xs text-destructive">
                    {t.error}{error && ` · ${error}`}
                  </li>
                )}
              </ul>
            </section>
          );
        })}
      </div>
    </main>
  );
}
