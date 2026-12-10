import { lazy, Suspense, useState, type CSSProperties } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@tauri-apps/api/core";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { getDownloadMessages, translations } from "@/lib/i18n";
import { AppSidebar, type Page } from "@/features/shell/AppSidebar";
import { WindowControls } from "@/features/shell/WindowControls";
import { useAppearance } from "@/features/settings/useAppearance";
import { useDesktopSettings } from "@/features/settings/useDesktopSettings";
import { useDownloadRunner } from "@/features/downloads/useDownloadRunner";
import type { DownloadTask } from "@/features/downloads/queue";
import { startWindowDrag } from "@/lib/window";
import "./App.css";

const DownloadPage = lazy(() => import("@/features/downloads/DownloadPage").then((module) => ({ default: module.DownloadPage })));
const DependenciesPage = lazy(() => import("@/features/dependencies/DependenciesPage").then((module) => ({ default: module.DependenciesPage })));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then((module) => ({ default: module.SettingsPage })));

function App() {
  const native = isTauri();
  const [page, setPage] = useState<Page>("download");
  const [dependenciesOpened, setDependenciesOpened] = useState(false);
  const [queue, setQueue] = useState<DownloadTask[]>([]);
  const appearance = useAppearance(native);
  const desktop = useDesktopSettings(native);
  const { downloading, startDownloads } = useDownloadRunner(queue, setQueue);
  const { language, colorScheme } = appearance;
  const t = translations[language];
  const pageMessages = getDownloadMessages(language);

  function changePage(nextPage: Page) {
    if (nextPage === "dependencies") setDependenciesOpened(true);
    setPage(nextPage);
  }

  return (
    <SidebarProvider
      style={{ "--sidebar-width": "13rem" } as CSSProperties}
      className="h-full min-h-0"
    >
      <AppSidebar language={language} page={page} onPageChange={changePage} />
      <SidebarInset className="min-h-0 min-w-0 overflow-hidden">
        <header
          className="app-titlebar flex h-12 shrink-0 items-center gap-2 border-b px-3"
          onMouseDown={startWindowDrag}
          onDoubleClick={(event) => {
            if (
              !native ||
              !(event.target instanceof Element) ||
              event.target.closest("button")
            )
              return;
            void getCurrentWindow().toggleMaximize();
          }}
        >
          <SidebarTrigger aria-label={t.toggleSidebar} />
          <h1 className="titlebar-drag flex-1 truncate text-sm font-medium">
            {page === "settings" ? t.settings : pageMessages[page]}
          </h1>
          <WindowControls t={t} />
        </header>
        <Suspense fallback={page === "download" && <main className="min-h-0 flex-1" aria-busy="true" />}>
          <DownloadPage language={language} active={page === "download"} queue={queue} setQueue={setQueue} downloading={downloading} onStartDownloads={startDownloads} />
        </Suspense>
        {dependenciesOpened && (
          <Suspense fallback={page === "dependencies" && <main className="min-h-0 flex-1" aria-busy="true" />}>
            <DependenciesPage language={language} active={page === "dependencies"} />
          </Suspense>
        )}
        {page === "plugins" ? (
          <main className="grid min-h-0 flex-1 place-items-center px-4 text-sm text-muted-foreground">
            {pageMessages.noPlugins}
          </main>
        ) : page === "settings" ? (
          <Suspense fallback={<main className="min-h-0 flex-1" aria-busy="true" />}>
            <SettingsPage language={language} colorScheme={colorScheme}
              onColorSchemeChange={appearance.changeColorScheme} onLanguageChange={appearance.changeLanguage}
              settings={desktop} />
          </Suspense>
        ) : null}
      </SidebarInset>
    </SidebarProvider>
  );
}

export default App;
