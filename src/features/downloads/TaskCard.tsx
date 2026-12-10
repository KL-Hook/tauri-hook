import { memo } from "react";
import { Ban, FolderOpen, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { getDownloadMessages } from "@/lib/i18n";
import { completedResolution, effectiveQuality } from "./media";
import type { DownloadLabels } from "./messages";
import { canChangeResolution, canRemoveTask, taskStatus, type DownloadTask } from "./queue";
import { TaskThumbnail } from "./TaskThumbnail";

const statusColors = {
  waiting: "text-muted-foreground",
  running: "text-sky-300",
  completed: "text-emerald-300",
  failed: "text-destructive",
  cancelled: "text-muted-foreground",
};

type TaskCardProps = {
  task: DownloadTask;
  t: ReturnType<typeof getDownloadMessages>;
  labels: DownloadLabels;
  native: boolean;
  selecting: boolean;
  selected: boolean;
  cancelling: boolean;
  actionError?: string;
  onSelect: (id: string, checked: boolean) => void;
  onResolution: (id: string, height: number | undefined) => void;
  onRetryPreview: (id: string) => void;
  onAuth: () => void;
  onOpenFolder: (task: DownloadTask) => void;
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
};

export const TaskCard = memo(function TaskCard({
  task, t, labels, native, selecting, selected, cancelling, actionError,
  onSelect, onResolution, onRetryPreview, onAuth, onOpenFolder, onCancel, onRemove,
}: TaskCardProps) {
  const status = taskStatus(task);
  const removable = canRemoveTask(task);
  const title = task.title ?? task.url;
  const progress = task.progress ?? 0;
  const resolution = status === "completed" ? completedResolution(task.outputHeight)
    : task.heights?.length ? effectiveQuality(task.quality, task.heights, task.selectedHeight) : undefined;
  const canChooseResolution = canChangeResolution(task) && Boolean(task.heights?.length);
  const canPreview = native && canChangeResolution(task) && !task.heights?.length;
  const preset = task.quality === "best" ? t.qualityOptions.best : task.quality && `≤ ${task.quality}`;
  const removeLabel = status === "completed" ? labels.close : labels.remove;
  const cancelLabel = cancelling ? labels.cancelling : labels.cancelDownload;

  return (
    <li className="flex min-w-0 items-start gap-2.5 rounded-lg border bg-card px-2.5 py-3 data-[selected=true]:border-primary/55 @md:gap-3 @md:px-3" data-selected={selected && removable}>
      {selecting && <input type="checkbox" className="mt-2 size-4 shrink-0 accent-primary disabled:opacity-40"
        aria-label={`${labels.selectTask} · ${title}`} checked={selected && removable} disabled={!removable}
        onChange={(event) => onSelect(task.id, event.target.checked)} />}
      <TaskThumbnail task={task} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={title}>{title}</p>
        {task.outputPath && <p className="mt-0.5 truncate text-xs text-muted-foreground" title={task.outputPath}>{task.outputPath.split(/[\\/]/).pop()}</p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          <span className={`inline-flex items-center gap-1.5 font-medium ${statusColors[status]}`}>
            <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {cancelling ? labels.cancelling : t[status]}
          </span>
          <span className="min-w-0 truncate" title={task.host}>{task.host.replace(/^www\./, "")}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-foreground/80">{task.format}</span>
          {canChooseResolution ? (
            <Select value={task.selectedHeight === undefined ? "auto" : `${task.selectedHeight}p`} onValueChange={(value) => {
              if (value) onResolution(task.id, value === "auto" ? undefined : Number(value.slice(0, -1)));
            }}>
              <SelectTrigger aria-label={`${t.quality} · ${title}`} className="h-6 min-w-16 px-1.5 text-xs tabular-nums"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">{resolution && task.selectedHeight === undefined ? `${labels.workspace.autoQuality} · ${resolution}` : labels.workspace.autoQuality}</SelectItem>
                {task.heights?.map((height) => <SelectItem key={height} value={`${height}p`}>{height}p</SelectItem>)}
              </SelectContent>
            </Select>
          ) : resolution ? <span className="tabular-nums">{resolution}</span>
            : status !== "completed" && preset && <span className="tabular-nums" title={labels.workspace.qualityLimit}>{preset}</span>}
          {canPreview && (task.previewResolved ? (
            <Button type="button" variant="ghost" size="xs" className="max-w-full px-1.5" onClick={() => task.previewNeedsAuth ? onAuth() : onRetryPreview(task.id)}
              title={task.previewNeedsAuth ? labels.qualityNeedsAuth : labels.qualityUnavailable}>
              <span className="truncate">{task.previewNeedsAuth ? labels.qualityNeedsAuth : labels.retryQuality}</span>
            </Button>
          ) : <span>{labels.checkingQuality}</span>)}
        </div>
        {status === "running" && <div className="mt-2 flex items-center gap-2">
          <div role="progressbar" aria-label={title} aria-valuenow={progress} className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-sky-400 motion-safe:transition-[width]" style={{ width: `${progress}%` }} />
          </div>
          <span className="text-xs tabular-nums text-muted-foreground" aria-hidden="true">{progress}%</span>
        </div>}
        {status === "failed" && <p className="mt-1.5 text-xs text-destructive">{labels.downloadError(task.error ?? "download_failed")}</p>}
        {actionError && <p role="alert" className="mt-1.5 text-xs text-destructive">{actionError}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-center gap-1 @md:flex-row">
        {status === "completed" && task.outputPath && native && (
          <Button type="button" variant="ghost" size="icon-sm" title={labels.folder} aria-label={labels.folder} onClick={() => onOpenFolder(task)}>
            <FolderOpen aria-hidden="true" />
          </Button>
        )}
        {task.submitted && native && (
          <Button type="button" variant="ghost" size="icon-sm" title={cancelLabel} aria-label={cancelLabel}
            disabled={cancelling} onClick={() => onCancel(task.id)}><Ban aria-hidden="true" /></Button>
        )}
        {removable && !selecting && (
          <Button type="button" variant="ghost" size="icon-sm" title={removeLabel} aria-label={removeLabel} onClick={() => onRemove(task.id)}>
            {status === "completed" ? <X aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
          </Button>
        )}
      </div>
    </li>
  );
});
