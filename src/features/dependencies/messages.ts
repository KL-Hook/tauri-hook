import type { LanguageCode } from "@/lib/i18n";

const messages = {
  en: { engine: "Video download engine", media: "Processes and merges media files", pending: "Not checked", checking: "Checking…", missing: "Not bundled", unavailable: "Unavailable", install: "Download and switch", update: "Update", select: "Use", selected: "In use", checkUpdate: "Check for updates", latest: "Up to date", updateAvailable: "Available", checkFailed: "Could not check for updates", busy: "Working…", downloading: "Downloading stable release", verifying: "Verifying download…", retry: "Retry", error: "yt-dlp operation failed", notInstalled: "Not installed", versions: { bundled: "Bundled", stable: "Stable" } },
  "zh-Hans": { engine: "视频下载引擎", media: "用于处理和合并媒体文件", pending: "未检测", checking: "检测中…", missing: "未随包附带", unavailable: "不可用", install: "下载并切换", update: "更新", select: "使用", selected: "使用中", checkUpdate: "检测更新", latest: "已是最新版", updateAvailable: "可更新至", checkFailed: "检测更新失败", busy: "处理中…", downloading: "正在下载稳定版", verifying: "正在校验下载文件…", retry: "重试", error: "yt-dlp 操作失败", notInstalled: "未安装", versions: { bundled: "内置版", stable: "稳定版" } },
  "zh-Hant": { engine: "影片下載引擎", media: "用於處理和合併媒體檔案", pending: "未偵測", checking: "偵測中…", missing: "未隨套件附帶", unavailable: "無法使用", install: "下載並切換", update: "更新", select: "使用", selected: "使用中", checkUpdate: "檢查更新", latest: "已是最新版", updateAvailable: "可更新至", checkFailed: "檢查更新失敗", busy: "處理中…", downloading: "正在下載穩定版", verifying: "正在驗證下載檔案…", retry: "重試", error: "yt-dlp 操作失敗", notInstalled: "未安裝", versions: { bundled: "內建版", stable: "穩定版" } },
};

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

export function getDependencyMessages(language: LanguageCode) {
  const locale = language === "zh-Hans" || language === "zh-Hant" ? language : "en";
  return {
    t: messages[locale],
    ff: ffmpegMessages[locale],
    sys: systemMessages[locale],
  };
}
