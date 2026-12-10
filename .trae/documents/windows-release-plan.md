# Windows 发布支持计划

## Context
当前 `release.yml` 仅构建 Linux Lite `.deb`。Windows x64 的 NSIS 构建和安装启动冒烟测试已存在于 `ci.yml`，但产物仅作为短期验证 artifact，不进入 GitHub Release。用户选择仅发布 Windows 安装包，不内置 yt-dlp/FFmpeg。

## 推荐方案
扩展现有 Linux Lite Release workflow，让同一版本 Release 同时包含 Linux 两种架构 `.deb` 和 Windows x64 NSIS 安装器；复用 CI 中已验证过的 Windows 构建及冒烟步骤。Windows 依赖由用户自行安装，发布说明需明确这一点；安装包目前无正式代码签名，应提示可能出现 SmartScreen 警告。

## 实施步骤
1. 修改 `.github/workflows/release.yml`：新增 Windows x64 build job，使用 `windows-2022`、Rust target `x86_64-pc-windows-msvc`、Bun `1.4.5`，安装冻结依赖，运行 TSC 与 Rust 测试，构建 `--bundles nsis --no-sign -- --locked`，复用 `ci.yml` 的安装器数量检查和静默安装/启动冒烟测试。
2. 将 Windows `.exe` 以独立 artifact 上传；Release job 依赖 Linux 与 Windows 构建成功，下载 Linux 与 Windows artifacts，验证产物为 2 个 `.deb` 和 1 个 `*-setup.exe`，统一生成覆盖三种安装包的 `SHA256SUMS`。
3. 保持只在推送 `v*` tag 时创建/更新 Release 草稿；`workflow_dispatch` 仅用于预验证构建，不创建 Release。草稿说明 Windows 需要自行安装 yt-dlp、FFmpeg，并说明未签名安装器的 SmartScreen 提示。
4. 发布版本须对应包含 workflow 改动的提交，tag 必须与 `src-tauri/tauri.conf.json` 版本一致；使用新版本/tag，不移动现有 tag。

## 关键复用位置
- `.github/workflows/ci.yml`：Windows 构建命令与 NSIS 安装启动冒烟测试。
- `.github/workflows/release.yml`：Linux matrix 构建、artifact 汇总、SHA256SUMS、草稿 Release 创建逻辑。
- `src-tauri/tauri.conf.json`：权威应用版本号。

## 验证
- 先通过 `workflow_dispatch` 验证 Linux 与 Windows 构建均完成，Windows NSIS 安装器数量、安装及启动冒烟测试通过，artifacts 可下载。
- 对新版本 tag 执行发布流程，检查 Release 草稿含 2 个 `.deb`、1 个 Windows `.exe` 和覆盖全部包的 `SHA256SUMS`。
- 在干净 Windows x64 环境中验证普通用户交互安装、启动及卸载，并确认工具缺失提示符合预期；下载后核对哈希，再手动发布草稿。
