# QT-Hook 技术文档

> `tauri-hook` 使用 Tauri 2、Rust、React、TypeScript、Vite、Tailwind CSS v4 与 shadcn/ui UI SDK。应用启动后打开 QT-Hook 设置页。

## 目录结构

```text
.
├── index.html                         # Vite HTML 入口，加载 src/main.tsx
├── package.json                       # 前端依赖和 bun 脚本
├── bun.lock                           # Bun 锁文件
├── components.json                    # shadcn 配置：ui-sdk / rhea / lucide
├── vite.config.ts                     # React、Tailwind Vite 插件、Tauri 开发端口
├── src/
│   ├── main.tsx                       # React 根入口
│   ├── App.tsx                        # 侧栏、页面导航、设置界面、窗口控件
│   ├── App.css                        # OKLCH 深色配色、窗口拖动区和全局样式
│   ├── lib/i18n.ts                    # 18 种语言、翻译和系统语言匹配
│   ├── lib/utils.ts                   # shadcn 类名工具
│   ├── features/downloads/            # 下载页、链接表单、队列、任务卡片与视频认证
│   ├── components/icons/              # QT-Hook Logo 和 SVG 图标
│   └── components/ui/                 # shadcn/ui UI SDK 组件
└── src-tauri/
    ├── Cargo.toml                     # Rust crate、Tauri 和桌面依赖
    ├── Cargo.lock                     # Rust 依赖锁文件
    ├── tauri.conf.json                # 窗口、Vite 命令、资源和打包配置
    ├── capabilities/default.json      # 主窗口最小权限清单
    ├── build.rs                       # tauri_build::build()
    ├── src/main.rs                    # 桌面可执行程序入口
    ├── src/lib.rs                     # 应用组装、共享守护与窗口生命周期
    ├── src/desktop.rs                 # 桌面设置持久化与系统集成命令
    ├── src/tray.rs                    # 托盘构建与主窗口显示切换
    └── icons/                          # 应用及平台图标
```

UI 基础配置已在 `components.json` 中确认：`ui-sdk-rhea`、Tailwind CSS v4、Lucide。组件位于 `src/components/ui/`，全局主题变量在 `src/App.css`。

## 环境与命令

本项目使用 **Bun** 管理前端依赖。当前已核对的工具版本：Bun 1.4.2、Tauri CLI 2.13.0、Rust 1.100.1。

在仓库根目录运行：

```bash
# 安装前端依赖
bun install --frozen-lockfile

# Vite 前端开发服务器（Tauri 配置的固定端口是 1420）
bun run dev

# 同时启动 Vite 和 Tauri 原生窗口
bun run tauri dev

# TypeScript 类型检查并构建 Vite 前端
bun run build

# Tauri debug 编译，不生成平台安装包
bun run tauri build --debug --no-bundle

# Rust 检查与测试
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Tauri 开发时运行 `bun run dev`。打包时，`scripts/build-tauri-frontend.ts` 执行前端构建，并在产物内容相同时保留 `dist` 的文件时间戳，方便 Cargo 复用编译缓存。开发服务器使用 `http://localhost:1420`，`strictPort: true`：如果端口已被其他 Vite 进程占用，`tauri dev` 会因为 Vite 命令锁而退出。请先停止占用该项目端口的 Vite/Tauri 实例，再启动，不要同时启动多个同项目 dev server。

## 前端结构和界面行为

- `src/main.tsx` 将 `App` 挂载到 `#root`。
- `src/App.tsx` 通过 `SidebarProvider` 管理桌面侧栏和窄窗口抽屉。
- 语言和配色同在首个设置区，其余设置按「启动与托盘」「网络连接」「运行与性能」分组。
- 主界面方向保持 `ltr`，包括阿拉伯语；阿拉伯语文本本身仍以阿拉伯文显示。这是刻意避免整个桌面侧栏和窗口控件镜像。
- `src/lib/i18n.ts` 有 18 个 locale：英语、简繁中文、日语、韩语、法语、德语、西班牙语、葡萄牙语、俄语、阿拉伯语、印地语、土耳其语、越南语、泰语、印尼语、意大利语和荷兰语。语言首次根据 `navigator.languages` 匹配，未匹配时回退英语；用户选择保存在 `localStorage`。
- 界面固定使用深色主题，配色默认中性灰，选择保存在 `localStorage`。
- 其他前端偏好以 `qt-hook-preferences` 保存在 `localStorage`。自动启动、托盘和硬件加速的权威状态来自 Rust 命令及桌面设置文件，不能仅以 localStorage 判断。
- UI 使用 shadcn 的 UI SDK `Select`、`Switch`、`ToggleGroup`、`Sidebar` 等组件；UI SDK 的下拉菜单以内嵌 popover 渲染。

## 设置功能与实际生效范围

| 设置 | 当前行为 | 位置/限制 |
|---|---|---|
| 界面语言 | 18 种语言切换，刷新后保留 | `src/lib/i18n.ts`、`localStorage` |
| 配色 | 七种深色配色，选择后即时应用 | `src/App.tsx`、CSS 变量在 `src/App.css` |
| 记住窗口大小 | 恢复上次正常窗口尺寸和最大化状态 | 默认关闭。关闭到托盘或退出时保存，不记录窗口位置 |
| 开机自动启动 | 通过 `tauri-plugin-autostart` 注册或注销，完成后读取系统状态 | 获取系统状态失败时禁用开关 |
| 显示托盘图标 | 通过 Rust 保存并创建/隐藏 TrayIcon | 依赖当前 OS 桌面及系统托盘服务；启动失败时选项会禁用 |
| 启动时最小化到托盘 | 已保存；下次创建窗口时如托盘已启用，则先将窗口隐藏 | 重新启动应用后生效 |
| 关闭时最小化到托盘 | 关闭请求时隐藏窗口、阻止进程退出 | 需要托盘存在且启用了托盘图标 |
| 代理模式 | 自动、关闭或手动 HTTP/HTTPS 代理 | 作用于连接测试、依赖下载与 yt-dlp。Linux 自动模式优先读取进程代理环境变量，未设置时读取 GNOME 兼容桌面的手动 HTTP/HTTPS 代理。手动地址仅接受无凭据的代理端点。WebView 中的图片加载由 WebView 自行处理 |
| 测试连接 | 使用已保存的代理向 `https://example.com/` 发送 HEAD 请求，区分超时、建立连接失败与 HTTP 状态错误 | 仅桌面 Tauri 内执行，8 秒超时 |
| 允许访问本地网络地址 | 关闭时 DNS 解析结果会过滤非公网 IP | 只保护 Rust 连接测试的域名解析；不授予通用网络访问或防火墙能力 |
| 禁用硬件加速 | Linux 在启动 WebKit 前选用兼容渲染路径，再应用 `HardwareAccelerationPolicy::Never` | 重启应用后生效。仅 Linux 显示该设置 |
| 连接测试期间保持系统唤醒 | 在网络测试期间创建 `keepawake` guard，测试结束即释放 | 位于「连接测试选项」 |

**本地网络访问的安全边界：** 关闭本选项时，Rust `reqwest` 连接测试采用受限 DNS resolver。代理模式继续生效，代理端可能独立解析并连接目标。公有地址过滤用于减少访问 loopback、私有、link-local、组播、保留 IPv4 与非全球单播 IPv6 地址的风险；这并不是覆盖所有特殊 IPv6 前缀的通用防火墙，生产环境仍建议在网络策略层强制限制出站范围。

## Tauri commands 与调用契约

Rust 命令定义在 `src-tauri/src/lib.rs`，集中由 `tauri::generate_handler!` 注册。前端通过 `@tauri-apps/api/core` 的 `invoke` 调用。

| Command | 参数 | 返回 | 作用 |
|---|---|---|---|
| `desktop_settings` | 无 | `DesktopSnapshot` | 返回托盘设置、托盘是否成功创建、当前平台硬件加速设置支持状态、autostart 状态 |
| `save_desktop_settings` | `{ settings: DesktopSettings }` | `DesktopSettings` | 校验并保存代理配置、窗口尺寸偏好、托盘和硬件加速设置，返回规范化后的设置 |
| `set_launch_at_startup` | `{ enabled: boolean }` | `boolean` | 更新开机启动配置后，返回系统报告的实际状态 |
| `test_connection` | `{ allowLocalNetwork: boolean, keepAwake: boolean }` | `number`，毫秒 | 对固定 HTTPS 服务进行带超时网络连通性测试 |

前端调用示例（参数名以 Tauri v2 的 camelCase serde/command 映射为准）：

```ts
import { invoke } from "@tauri-apps/api/core";

const settings = await invoke<DesktopSnapshot>("desktop_settings");
await invoke("set_launch_at_startup", { enabled: true });
await invoke("save_desktop_settings", {
  settings: {
    rememberWindowSize: false,
    showTrayIcon: true,
    minimizeToTrayOnStartup: false,
    minimizeToTrayOnClose: true,
    disableHardwareAcceleration: false,
    proxy: { mode: "auto" },
  },
});
const milliseconds = await invoke<number>("test_connection", {
  allowLocalNetwork: true,
  keepAwake: false,
});
```

网络测试固定请求 `https://example.com/`。Rust 命令用结构化错误报告超时、连接失败和非成功 HTTP 状态等情况。成功时返回毫秒耗时。

### Rust 设置文件

桌面设置保存在 Tauri `app_config_dir()/desktop-settings.json`。每次更新先写入临时文件，再用重命名替换目标文件。应用标识保持 `top.hook`，旧版与新版可能共用本地桌面设置。旧桌面设置缺少 `proxy` 字段时默认使用自动模式。语言、配色和连接测试偏好另存于 WebView 的 `localStorage`，是否沿用取决于 WebView 数据目录和来源地址。

## 无边框窗口、托盘与 capability

`src-tauri/tauri.conf.json` 配置了 `decorations: false`、800×600 默认尺寸和 560×400 最小尺寸。`src/App.tsx` 的标题栏用 `startDragging` 和双击最大化实现窗口拖动/最大化；右侧控件调用 minimize、toggleMaximize、close。`src-tauri/capabilities/default.json` 将前端窗口权限限定到 `main`。托盘和自启动由 Rust 处理，前端通过项目自己的 commands 访问自启动状态。

Rust 侧 TrayIcon id 为 `qt-hook-tray`，菜单包含「显示 / 隐藏」和「退出」。首次使用英文。手动选择界面语言后，托盘在下次启动时应用该语言。在派发托盘左键点击事件的平台上，左键可以切换窗口的显示与隐藏。Tauri 的默认 Linux 托盘实现依赖菜单来恢复窗口。托盘创建失败时应用继续启动，但托盘相关设置会禁用；使用 Linux 时须确保桌面环境提供可工作的 StatusNotifier/libayatana/AppIndicator 托盘服务。关闭窗口后隐藏只在托盘有效且对应选项启用时生效。

Linux 出现白屏或绘制异常时，可从终端运行 `tauri-hook --disable-hardware-acceleration`。该参数只作用于本次启动，并直接显示主窗口，即使已配置静默启动。开发构建可用 `./src-tauri/target/debug/tauri-hook --disable-hardware-acceleration`。

## 网络和权限模型

- Rust 网络测试使用 `reqwest 0.13`、Rustls 与系统代理 feature。
- 网络请求只在用户触发“测试连接”时发出；传入 command 的窗口限定为 `main`。
- `allowLocalNetwork=false` 时对测试目标使用公网地址过滤 resolver；当前该开关并不拦截 UI WebView 或其他未来 Rust command 的网络访问。
- 项目没有注册 Tauri filesystem、shell 或 arbitrary process plugin；系统代理由 Rust 网络 client 按配置支持。
- `csp` 当前为 `null`。部署到不可信内容环境前，应重新评估 Content Security Policy 和可访问的网络目标范围。

## 测试与故障排查

1. **前端类型/构建：** `bun run build`。检查输出中的第一条 TypeScript 或 Vite 错误。
2. **Rust lint：** `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`。
3. **Rust 测试：** `cargo test --locked --manifest-path src-tauri/Cargo.toml`。
4. **Tauri debug 构建：** `bun run tauri build --debug --no-bundle`。目标平台依赖缺失时先检查 `bun run tauri info`、`rustc --version`、系统 WebView 和 Linux GTK/WebKit 开发包。
5. **`vite` 锁冲突：** 若出现 “Found another Vite dev process for this project”，先检查是否已有本项目 `bun run dev` / `tauri dev` 实例运行；不要为绕过锁而无条件启用 `--bypass-lock`。
6. **Linux 托盘不可见：** 查看 Tauri 启动日志中 `QT-Hook tray unavailable`，并确认桌面有 AppIndicator/StatusNotifier 服务。若无托盘服务，窗口仍可运行，但托盘/最小化到托盘选项不可用。
7. **网络测试失败：** 先分辨 DNS、代理、超时与 HTTP status；检查系统代理配置和访问 `example.com:443` 的能力。若关闭“允许访问本地网络地址”，测试会对本机 DNS 解析结果过滤非公网地址，已保存的代理模式仍然生效。
8. **原生桌面自动化：** 在当前不支持窗口捕获的 Wayland compositor 上，Computer Use 的截图验证可能不可用；此时不要声称已完成原生交互截图验证。

## 已知范围与后续事项

- Settings 的系统集成项是桌面专属，浏览器预览会禁用这些开关和网络测试。
- 安装包产品名和 Cargo/npm 包名是 `tauri-hook`，窗口标题为 `QT-Hook`。应用标识 `top.hook` 与旧项目一致。

## 实现参考

- Firefox 的连接设置为自动、直连和手动代理的交互提供参考。 [Firefox 源码](https://github.com/mozilla-firefox/firefox/blob/main/browser/locales/en-US/browser/preferences/connection.ftl)
- Clash Verge Rev 的桌面集成把自启动和静默启动分开，并读取系统的实际自启动状态。 [Clash Verge Rev 源码](https://github.com/clash-verge-rev/clash-verge-rev/blob/4dc515ba/src-tauri/src/core/sysopt.rs)
- VS Code 提供重启生效的 GPU 排障设置与启动参数。 [VS Code 文档](https://code.visualstudio.com/updates/v1_40#_disable-gpu-acceleration)
- PowerToys Awake 在唤醒任务结束后恢复系统电源行为。 [PowerToys 文档](https://learn.microsoft.com/windows/powertoys/awake)

## 下载界面

下载页底栏的「下载设置」可选择下载位置和 Cookie 来源。保存后，下次开始的下载批次使用新位置；已启动的批次仍使用启动时的目录。「下载目录」打开当前保存位置，默认是系统下载目录下的 `QT-Hook` 文件夹。队列可按状态筛选，选择模式支持批量移除当前筛选结果中的任务。

桌面端在单条或批量入队后，使用所选 yt-dlp 查询标题、封面地址和时长。队列通过 WebView 加载封面，B 站封面地址会转为 HTTPS，加载失败时显示媒体图标。下载时 Rust 串行运行队列，通过 Tauri IPC 回传进度和输出路径。文件保存在下载设置指定的目录。音视频合并、音频提取和 MKV 输出需要 FFmpeg。在「依赖 → FFmpeg」可下载、更新应用管理版，或选择系统版。应用管理版会校验发行资产的 SHA-256；GitHub API 不可用时会改用发行页提供的校验文件，并在 `ffmpeg` 与 `ffprobe` 都可运行后启用新版本；尚未安装时会探测 PATH 和常见安装路径。 [Youwee 下载实现](https://github.com/vanloctech/youwee/blob/c315aa60fff3beae52e1308224432e4701bfb267/src-tauri/src/commands/download.rs) · [Youwee 元数据实现](https://github.com/vanloctech/youwee/blob/c315aa60fff3beae52e1308224432e4701bfb267/src-tauri/src/commands/video.rs)

## Linux 安装包分类

| 构建类型 | 随包安装的工具 | 构建命令 |
| --- | --- | --- |
| `lite` | 无 | `bun run build:deb lite` |
| `full` | yt-dlp、FFmpeg 和 FFprobe | `bun run build:deb full` |
| `ytdlp` | 仅 yt-dlp | `bun run build:deb ytdlp` |
| `ffmpeg` | 仅 FFmpeg 和 FFprobe | `bun run build:deb ffmpeg` |

在目标 Linux 架构上构建，输出位于 `src-tauri/target/dist/`。加 `--debug` 可生成测试包。Lite 和 Full 使用相同的 Debian 包名和应用版本，可以作为同一个 GitHub Release 的两个附件。附件名和包内的 `/usr/lib/tauri-hook/edition` 记录构建类型。

「依赖 → yt-dlp」根据实际检测结果显示来源。Lite 和仅内置 FFmpeg 的安装包显示「稳定版」和「系统版」。随包附带 yt-dlp 时会显示「内置版」，检测到文件但无法运行时显示「不可用」。稳定版保存在应用本地数据目录，可在依赖页下载和更新，无需管理员权限。

### GitHub Actions 自动发布

仓库的 `.github/workflows/release.yml` 使用 Ubuntu 24.04 的 amd64 和 arm64 原生 runner 并行构建 Lite `.deb`，安装系统依赖、恢复 Cargo 缓存、运行测试并检查包的版本、架构和内容。两种架构均成功后，自动创建包含安装包和 `SHA256SUMS` 的 GitHub Release 草稿。带 `-beta` 等预发行后缀的标签会标记为 Pre-release。

首次使用时，将工作流提交并推送到 GitHub。可以在 Actions → Linux Lite release → Run workflow 手动测试；手动运行只生成可下载的 Artifacts，不创建 Release。正式发布时，先更新 `src-tauri/tauri.conf.json` 的 `version` 并提交，确保标签与版本一致。例如：

```bash
# 确认工作流及版本修改已提交，并推送当前分支
git push origin main
git tag v0.1.0-beta.1
git push origin v0.1.0-beta.1
```

在 GitHub Releases 中检查草稿，确认两个架构的安装包后点击 Publish release。用户可以下载对应架构的 `.deb` 和 `SHA256SUMS`，使用 `sha256sum --ignore-missing -c SHA256SUMS` 校验文件。工作流使用 GitHub 内置 `GITHUB_TOKEN`，无需自建访问令牌；仓库需启用 Actions，并允许发布任务的 `contents: write` 权限。当前自动发布仅包含 Lite；Full 内置 GPL FFmpeg 的分发合规确认后再纳入发布流程。

### 本地开发与交叉构建

`bun run tauri dev` 启动普通开发环境。`bun run dev:bundled` 用于验证内置 yt-dlp。脚本会准备固定版本的官方 yt-dlp，并校验锁定的 SHA-256。

如果需要交叉构建仅内置 yt-dlp 的安装包，先运行 `bun run scripts/prepare-ytdlp.ts <目标三元组>`，再执行 `bun run tauri build --config src-tauri/tauri.sidecar.conf.json --target <目标三元组>`。内置程序名为 `qt-hook-yt-dlp`，Windows 上带 `.exe` 后缀。

### Full 构建的 FFmpeg 下载

`bun run build:deb full` 和 `bun run build:deb ffmpeg` 使用 `scripts/prepare-ffmpeg.ts` 中固定的 FFmpeg-Builds 发行标签、资产名和各架构 SHA-256。脚本校验 Linux x86_64 或 arm64 的静态 GPL 归档，提取 `ffmpeg` 与 `ffprobe` 并试运行，再将两个程序打入包。归档与提取文件缓存在 `src-tauri/binaries/ffmpeg/`，该目录已加入 Git 忽略规则。需要预先安装 `tar` 和 xz (`xz-utils`)。升级随包版本时，请同步更新脚本中的发行标签、构建名和两个架构的 SHA-256。

也可以单独运行 `bun run prepare:ffmpeg` 准备并验证本机目标架构。发行 GPL 构建前，需检查上游许可证并确保对应源代码和构建信息可供分发。应用会在「依赖 → FFmpeg」显示可用的内置版，并保留用户选择的可用工具来源。
