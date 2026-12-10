import type { LanguageCode } from "@/lib/i18n";

export const browsers = [
  ["brave", "Brave"],
  ["chrome", "Chrome"],
  ["chromium", "Chromium"],
  ["edge", "Edge"],
  ["firefox", "Firefox"],
  ["opera", "Opera"],
  ["safari", "Safari"],
  ["vivaldi", "Vivaldi"],
  ["whale", "Whale"],
] as const;

export const modes = ["off", "browser", "file"] as const;
export type CookieMode = (typeof modes)[number];
export type Browser = (typeof browsers)[number][0];

export type DetectedBrowser = { browser: Browser; profiles: { value: string; label: string }[] };

export type AuthSettings = {
  mode: CookieMode;
  browser: Browser | null;
  profile: string | null;
  cookieFile: string | null;
  downloadDirectory: string | null;
};

const english = {
  title: "Download settings",
  directory: "Download location",
  defaultDirectory: "Default location",
  resetDirectory: "Use default location",
  directoryError: "Could not use this folder. Choose an existing folder and try again.",
  source: "Cookie source",
  off: "Off",
  browser: "From browser",
  file: "From file",
  browserLabel: "Browser",
  selectBrowser: "Select a browser",
  profile: "Profile",
  automaticProfile: "Automatic",
  selectProfile: "Select a browser profile",
  detectingBrowsers: "Detecting browsers…",
  noBrowsers: "No browsers with a usable cookie profile detected",
  browserDetectionFailed: "Browser detection failed",
  fileLabel: "Netscape cookie file",
  noFile: "No file selected",
  browse: "Browse",
  loading: "Loading settings…",
  retry: "Retry",
  cancel: "Cancel",
  save: "Save",
  saving: "Saving…",
  loadError: "Could not load download settings.",
  resetSettings: "Reset settings",
  saveError: "Could not save download settings.",
  pickerError: "Could not open the cookie file picker.",
  browserRequired: "Select a browser.",
  invalidProfile: "Select an available browser profile.",
  fileRequired: "Choose a cookie file using Browse.",
  invalidFile: "Choose a readable Netscape-format cookie file (up to 16 MB).",
};

const simplified: typeof english = {
  title: "下载设置",
  directory: "设置下载位置",
  defaultDirectory: "默认位置",
  resetDirectory: "恢复默认位置",
  directoryError: "无法使用此文件夹，请重新选择。",
  source: "Cookie 来源",
  off: "关闭",
  browser: "从浏览器",
  file: "从文件",
  browserLabel: "浏览器",
  selectBrowser: "选择浏览器",
  profile: "配置文件",
  automaticProfile: "自动",
  selectProfile: "选择配置文件",
  detectingBrowsers: "正在检测浏览器…",
  noBrowsers: "未检测到有可用 Cookie 配置文件的浏览器",
  browserDetectionFailed: "浏览器检测失败",
  fileLabel: "Netscape Cookie 文件",
  noFile: "未选择文件",
  browse: "浏览",
  loading: "正在加载设置…",
  retry: "重试",
  cancel: "取消",
  save: "保存",
  saving: "正在保存…",
  loadError: "无法加载下载设置。",
  resetSettings: "恢复默认设置",
  saveError: "无法保存下载设置。",
  pickerError: "无法打开 Cookie 文件选择器。",
  browserRequired: "请选择浏览器。",
  invalidProfile: "请选择可用的浏览器配置文件。",
  fileRequired: "请通过「浏览」选择 Cookie 文件。",
  invalidFile: "请选择可读取的 Netscape 格式 Cookie 文件（最多 16 MB）。",
};

const traditional: typeof english = {
  title: "下載設定",
  directory: "設定下載位置",
  defaultDirectory: "預設位置",
  resetDirectory: "恢復預設位置",
  directoryError: "無法使用此資料夾，請重新選擇。",
  source: "Cookie 來源",
  off: "關閉",
  browser: "從瀏覽器",
  file: "從檔案",
  browserLabel: "瀏覽器",
  selectBrowser: "選擇瀏覽器",
  profile: "設定檔",
  automaticProfile: "自動",
  selectProfile: "選擇設定檔",
  detectingBrowsers: "正在偵測瀏覽器…",
  noBrowsers: "未偵測到有可用 Cookie 設定檔的瀏覽器",
  browserDetectionFailed: "瀏覽器偵測失敗",
  fileLabel: "Netscape Cookie 檔案",
  noFile: "未選擇檔案",
  browse: "瀏覽",
  loading: "正在載入設定…",
  retry: "重試",
  cancel: "取消",
  save: "儲存",
  saving: "正在儲存…",
  loadError: "無法載入下載設定。",
  resetSettings: "恢復預設設定",
  saveError: "無法儲存下載設定。",
  pickerError: "無法開啟 Cookie 檔案選擇器。",
  browserRequired: "請選擇瀏覽器。",
  invalidProfile: "請選擇可用的瀏覽器設定檔。",
  fileRequired: "請透過「瀏覽」選擇 Cookie 檔案。",
  invalidFile: "請選擇可讀取的 Netscape 格式 Cookie 檔案（最多 16 MB）。",
};

export type AuthMessageKey = keyof typeof english;

const commandErrors: Record<string, AuthMessageKey> = {
  download_directory_unavailable: "directoryError",
  download_auth_browser_required: "browserRequired",
  download_auth_browser_unavailable: "noBrowsers",
  download_auth_invalid_profile: "invalidProfile",
  download_auth_file_required: "fileRequired",
  download_auth_file_not_selected: "fileRequired",
  download_auth_invalid_file: "invalidFile",
};

export function getAuthMessages(language: LanguageCode) {
  return language === "zh-Hans" ? simplified : language === "zh-Hant" ? traditional : english;
}

export function getErrorMessage(error: unknown, fallback: AuthMessageKey): AuthMessageKey {
  return typeof error === "string" && Object.prototype.hasOwnProperty.call(commandErrors, error)
    ? commandErrors[error]
    : fallback;
}
