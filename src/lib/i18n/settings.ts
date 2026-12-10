import type { LanguageCode } from "./languages";

const settingsMessages = {
  en: {
    proxyAuto: "Automatic",
    proxyDirect: "Off",
    proxyManual: "Manual",
    proxyAddress: "Proxy address",
    saveProxy: "Save",
    invalidProxy: "Enter an HTTP or HTTPS proxy address without credentials or a path.",
    settingsError: "Could not load or save desktop settings.",
    settingsLoadError: "Desktop settings could not be loaded. Retry to read the current system values.",
    retrySettings: "Retry loading settings",
    saved: "Saved",
    saving: "Saving…",
    loadingSettings: "Loading system settings…",
    autostartUnavailable: "Could not read the system startup status.",
    testOptions: "Connection test options",
    localNetworkHint: "When off, the test filters local addresses during local DNS resolution. A proxy may resolve the target separately.",
    keepAwakeDuringTest: "Keep the system awake during the test",
    graphicsRecovery: "Troubleshooting mode requested hardware acceleration off for this session.",
    timeout: "The connection test timed out.",
    connect: "Could not connect. Check DNS, TLS, and the selected proxy mode.",
    client: "Could not initialize the network client.",
    keepAwake: "Could not keep the system awake. Turn off that test option and retry.",
    http: "The test endpoint returned HTTP",
  },
  "zh-Hans": {
    proxyAuto: "自动",
    proxyDirect: "关闭",
    proxyManual: "手动",
    proxyAddress: "代理地址",
    saveProxy: "保存",
    invalidProxy: "请输入不带账号、密码或路径的 HTTP 或 HTTPS 代理地址。",
    settingsError: "无法读取或保存桌面设置。",
    settingsLoadError: "无法读取桌面设置。重试后会重新读取系统当前状态。",
    retrySettings: "重试读取设置",
    saved: "已保存",
    saving: "正在保存…",
    loadingSettings: "正在读取系统设置…",
    autostartUnavailable: "无法读取系统自启动状态。",
    testOptions: "连接测试选项",
    localNetworkHint: "关闭后，测试会在本机 DNS 解析时过滤本地地址。代理仍可能在另一端解析目标。",
    keepAwakeDuringTest: "连接测试期间保持系统唤醒",
    graphicsRecovery: "本次启动请求关闭界面硬件加速，用于排查显示故障。",
    timeout: "连接测试超时。",
    connect: "无法建立连接。请检查 DNS、TLS 和所选代理模式。",
    client: "无法初始化网络客户端。",
    keepAwake: "无法保持系统唤醒。请关闭该测试选项后重试。",
    http: "测试地址返回 HTTP",
  },
  "zh-Hant": {
    proxyAuto: "自動",
    proxyDirect: "關閉",
    proxyManual: "手動",
    proxyAddress: "代理伺服器位址",
    saveProxy: "儲存",
    invalidProxy: "請輸入不含帳號、密碼或路徑的 HTTP 或 HTTPS 代理伺服器位址。",
    settingsError: "無法讀取或儲存桌面設定。",
    settingsLoadError: "無法讀取桌面設定。重試後會重新讀取系統目前狀態。",
    retrySettings: "重試讀取設定",
    saved: "已儲存",
    saving: "正在儲存…",
    loadingSettings: "正在讀取系統設定…",
    autostartUnavailable: "無法讀取系統自動啟動狀態。",
    testOptions: "連線測試選項",
    localNetworkHint: "關閉後，測試會在本機 DNS 解析時篩除本地位址。代理伺服器仍可能在另一端解析目標。",
    keepAwakeDuringTest: "在連線測試期間保持系統喚醒",
    graphicsRecovery: "此次啟動要求關閉介面硬體加速，用於排查顯示問題。",
    timeout: "連線測試逾時。",
    connect: "無法建立連線。請檢查 DNS、TLS 和所選的代理模式。",
    client: "無法初始化網路用戶端。",
    keepAwake: "無法保持系統喚醒。請關閉此測試選項後重試。",
    http: "測試位址回傳 HTTP",
  },
} as const;

export function getSettingsMessages(language: LanguageCode) {
  const messages = settingsMessages[language === "zh-Hans" || language === "zh-Hant" ? language : "en"];
  return {
    ...messages,
    connectionError(error: unknown, fallback: string) {
      switch (error) {
        case "invalidProxy": return messages.invalidProxy;
        case "timeout": return messages.timeout;
        case "connect": return messages.connect;
        case "client": return messages.client;
        case "keepAwake": return messages.keepAwake;
      }
      if (typeof error === "object" && error && "http" in error && typeof error.http === "number") {
        return `${messages.http} ${error.http}.`;
      }
      return fallback;
    },
  };
}

// Label, then Neutral, Stone, Zinc, Mauve, Olive, Mist and Taupe.
export const colorSchemeMessages = {
  en: ["Color scheme", "Neutral", "Stone", "Zinc", "Mauve", "Olive", "Mist", "Taupe"],
  "zh-Hans": ["配色", "中性灰", "石灰色", "锌灰", "灰紫", "橄榄灰", "雾灰", "灰褐"],
  "zh-Hant": ["配色", "中性灰", "石灰色", "鋅灰", "灰紫", "橄欖灰", "霧灰", "灰褐"],
  ja: ["配色", "ニュートラル", "ストーン", "ジンク", "モーブ", "オリーブ", "ミスト", "トープ"],
  ko: ["색상 구성", "중성 회색", "스톤", "아연색", "회보라", "올리브", "안개색", "회갈색"],
  fr: ["Palette", "Neutre", "Pierre", "Zinc", "Mauve", "Olive", "Brume", "Taupe"],
  de: ["Farbschema", "Neutral", "Stein", "Zink", "Malve", "Oliv", "Nebel", "Graubraun"],
  es: ["Paleta", "Neutro", "Piedra", "Zinc", "Malva", "Oliva", "Niebla", "Topo"],
  pt: ["Paleta", "Neutro", "Pedra", "Zinco", "Malva", "Oliva", "Névoa", "Cinza-acastanhado"],
  ru: ["Цветовая схема", "Нейтральная", "Камень", "Цинк", "Серо-лиловая", "Оливковая", "Туман", "Серо-коричневая"],
  ar: ["نظام الألوان", "محايد", "حجري", "زنك", "بنفسجي رمادي", "زيتوني", "ضبابي", "بني رمادي"],
  hi: ["रंग योजना", "तटस्थ", "पत्थरीला", "जस्ता", "धूसर बैंगनी", "जैतूनी", "धुंधला", "धूसर भूरा"],
  tr: ["Renk düzeni", "Nötr", "Taş", "Çinko", "Soluk mor", "Zeytin", "Sis", "Gri kahve"],
  vi: ["Bảng màu", "Trung tính", "Xám đá", "Xám kẽm", "Tím xám", "Ô liu", "Xám sương", "Nâu xám"],
  th: ["ชุดสี", "เทากลาง", "เทาหิน", "เทาสังกะสี", "ม่วงอมเทา", "เขียวมะกอก", "เทาหมอก", "น้ำตาลอมเทา"],
  id: ["Skema warna", "Netral", "Batu", "Seng", "Ungu kelabu", "Zaitun", "Kabut", "Cokelat kelabu"],
  it: ["Palette", "Neutro", "Pietra", "Zinco", "Malva", "Oliva", "Nebbia", "Tortora"],
  nl: ["Kleurenschema", "Neutraal", "Steen", "Zink", "Mauve", "Olijf", "Mist", "Taupe"],
} as const satisfies Record<LanguageCode, readonly [string, string, string, string, string, string, string, string]>;
