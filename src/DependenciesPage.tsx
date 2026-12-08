import { Film, Terminal } from "lucide-react";
import type { LanguageCode } from "@/lib/i18n";

const messages = {
  en: { engine: "Video download engine", media: "Processes and merges media files", pending: "Not checked", source: "Source", managed: "App managed", system: "System package manager", versions: ["Bundled", "Stable", "Nightly"] },
  "zh-Hans": { engine: "视频下载引擎", media: "用于处理和合并媒体文件", pending: "未检测", source: "来源", managed: "应用管理", system: "系统（包管理器）", versions: ["内置版", "稳定版", "每日构建"] },
  "zh-Hant": { engine: "影片下載引擎", media: "用於處理和合併媒體檔案", pending: "未偵測", source: "來源", managed: "應用程式管理", system: "系統（套件管理員）", versions: ["內建版", "穩定版", "每日建置"] },
};

export function DependenciesPage({ language }: { language: LanguageCode }) {
  const t = messages[language === "zh-Hans" || language === "zh-Hant" ? language : "en"];
  const dependencies = [
    { name: "yt-dlp", description: t.engine, upstream: "github.com/yt-dlp/yt-dlp", icon: Terminal, color: "bg-orange-600" },
    { name: "FFmpeg", description: t.media, upstream: "ffmpeg.org", icon: Film, color: "bg-emerald-700" },
  ];

  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
      <div className="mx-auto grid max-w-7xl gap-4">
        {dependencies.map(({ name, description, upstream, icon: Icon, color }) => (
          <section key={name} aria-label={name} className="rounded-2xl border bg-card p-4 text-card-foreground">
            <header className="flex items-center gap-3 border-b pb-3">
              <span className={`grid size-11 shrink-0 place-items-center rounded-xl text-white ${color}`}>
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold">{name}</h2>
                  <span className="rounded-lg bg-muted px-2 py-0.5 text-xs text-muted-foreground">{t.pending}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
              </div>
            </header>
            <div className="py-3">
              <p className="mb-2 text-xs text-muted-foreground">{t.source}</p>
              <ul className="grid grid-cols-2 gap-2 text-center text-sm text-muted-foreground">
                {[t.managed, t.system].map((source) => (
                  <li key={source} className="rounded-lg border border-dashed px-2 py-1.5">{source}</li>
                ))}
              </ul>
            </div>
            {name === "yt-dlp" && (
              <ul className="grid gap-1 border-t py-2">
                {t.versions.map((version) => (
                  <li key={version} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm">
                    <span aria-hidden="true" className="size-3.5 rounded-full border border-muted-foreground/50" />
                    {version}
                  </li>
                ))}
              </ul>
            )}
            <footer className="border-t pt-3 text-xs text-muted-foreground">{upstream}</footer>
          </section>
        ))}
      </div>
    </main>
  );
}
