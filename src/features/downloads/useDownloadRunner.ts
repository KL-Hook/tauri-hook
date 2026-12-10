import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { isRunnable, type DownloadTask } from "./queue";

type TaskEvent =
  | { id: string; status: "running"; percent: number }
  | { id: string; status: "completed"; path: string; height?: number | null }
  | { id: string; status: "cancelled" }
  | { id: string; status: "failed"; error: string };

/** Queue previews and the native download batch that turns runnable tasks into requests. */
export function useDownloadRunner(queue: DownloadTask[], setQueue: Dispatch<SetStateAction<DownloadTask[]>>) {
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
  }, [previewId, previewUrl, previewRevision, setQueue]);

  async function startDownloads() {
    if (!isTauri() || downloading) return;
    const requests = queue
      .filter(isRunnable)
      .map(({ id, url, quality, heights, selectedHeight, format }) => {
        const exactHeight = selectedHeight !== undefined && !!heights?.includes(selectedHeight);
        return { id, url, quality: exactHeight ? `${selectedHeight}p` : quality, exactHeight, format };
      });
    if (!requests.length) return;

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

  return { downloading, startDownloads };
}
