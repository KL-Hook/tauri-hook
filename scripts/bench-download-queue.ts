// 下载队列数据路径基准：验证 1000 任务规模下的派生与更新成本。
// 运行：bun run bench:queue
import {
  canRemoveTask,
  createTask,
  summarizeQueue,
  type DownloadTask,
} from "../src/features/downloads/queue";

const statuses = ["waiting", "running", "completed", "failed", "cancelled"] as const;

function makeQueue(size: number): DownloadTask[] {
  return Array.from({ length: size }, (_, index) => ({
    id: `task-${index}`,
    url: `https://example.com/video/${index}`,
    host: "example.com",
    quality: "1080p",
    format: "mp4",
    status: statuses[index % statuses.length],
    title: `Video ${index}`,
    thumbnail: `https://example.com/cover/${index}.jpg`,
  }));
}

let sink = 0;

function measure(name: string, iterations: number, run: () => number) {
  for (let index = 0; index < Math.min(iterations, 5000); index++) sink += run();
  const started = performance.now();
  for (let index = 0; index < iterations; index++) sink += run();
  const elapsed = performance.now() - started;
  const perOperation = elapsed / iterations;
  console.log(
    `${name.padEnd(44)} ${String(iterations).padStart(7)} ops  ${perOperation.toFixed(4)} ms/op  ${(1000 / perOperation).toFixed(0)} ops/s`,
  );
}

const queue100 = makeQueue(100);
const queue1000 = makeQueue(1000);
const extraTask = makeQueue(1)[0];

console.log(`Bun ${Bun.version}  queue sizes: 100 / 1000 tasks\n`);

measure("summarizeQueue(100, all)", 50000, () => summarizeQueue(queue100, "all").runnable);
measure("summarizeQueue(1000, all)", 20000, () => summarizeQueue(queue1000, "all").runnable);
measure("summarizeQueue(1000, failed)", 20000, () => {
  const summary = summarizeQueue(queue1000, "failed");
  return summary.visibleTasks.length;
});
measure("summarizeQueue(1000, waiting)", 20000, () => {
  const summary = summarizeQueue(queue1000, "waiting");
  return summary.visibleTasks.length;
});
measure("update one task in 1000 (map)", 2000, () => {
  const target = "task-500";
  const next = queue1000.map((task) => task.id === target ? { ...task, progress: 42 } : task);
  return next.length;
});
measure("append one task to 1000", 5000, () => {
  const next = [...queue1000, extraTask];
  return next.length;
});
measure("enqueue 100 tasks", 20000, () => {
  const next = [...queue1000, ...queue100];
  return next.length;
});
measure("selectable filter (1000, selecting)", 20000, () => {
  let count = 0;
  for (const task of queue1000) if (canRemoveTask(task)) count++;
  return count;
});
measure("createTask x1000", 2000, () => {
  let count = 0;
  for (const task of queue1000) {
    count += createTask(new URL(task.url), "mp4", "1080p").id.length > 0 ? 1 : 0;
  }
  return count;
});

console.log(`\nchecksum ${sink}`);
