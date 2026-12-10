# Context

用户确认要求“文档与配置都落地”：tauri-hook 仓库需实际拥有一个覆盖 Windows/Linux/macOS 的整合 CI 和三个平台独立 CI；Next-web 博客同步提供四份完整 YAML、清楚的职责边界和操作方法。当前只有整合 CI `ci.yml`，文章已含三份拟拆分配置但描述不准确。需要让实际配置与文章完全对应，同时不误改现有 Release 工作流语义。

# 实施步骤

1. 以文章中的三份单平台 YAML 为基础，对照当前 `.github/workflows/ci.yml` 校准检查命令、runner、Rust target、安装冒烟步骤、Artifact 路径及保留时间；为配置补全必要说明，并在仓库新增 `ci-linux.yml`、`ci-windows.yml`、`ci-macos.yml`。保留并确保 `ci.yml` 是完整三平台整合版。四个 CI 各自 workflow_dispatch 手动触发，concurrency 分组互不影响。
2. 更新 `/home/hook/桌面/hook/Next-web/content/blog/tauri-hook-github-actions.md`，使四份完整代码块逐项对应仓库四个文件；修正拼写、矩阵/平台边界、Linux 不产安装包、Artifact/并发说明和文件保留策略。明确介绍当前文件结构、四份工作流选择场景及如何在 GitHub Actions 运行。
3. 同步校准文章中现有 `release.yml` 的边界描述：它维持 Linux Lite 与 Windows 安装包手动构建行为；现行仅 `workflow_dispatch`，标签条件下的 Release 草稿 job 不会由推送触发。除非确认必要，不修改 `release.yml`。

# 关键文件

- 修改：`/home/hook/桌面/hook/tauri-hook/.github/workflows/ci.yml`
- 新增：`/home/hook/桌面/hook/tauri-hook/.github/workflows/ci-linux.yml`
- 新增：`/home/hook/桌面/hook/tauri-hook/.github/workflows/ci-windows.yml`
- 新增：`/home/hook/桌面/hook/tauri-hook/.github/workflows/ci-macos.yml`
- 修改：`/home/hook/桌面/hook/Next-web/content/blog/tauri-hook-github-actions.md`
- 参考不改：`/home/hook/桌面/hook/tauri-hook/.github/workflows/release.yml`
- Next-web 博客规范：`/home/hook/桌面/hook/Next-web/docs/content-pages.md`

# 验证

- 比较文章四份代码块与实际四个 workflow 文件，确保配置一致、边界明确且无整个平台流程被错误省略。
- 用 YAML 解析器或 `actionlint` 检查四个 workflow；核对所有引用 action、触发器、并发组、Artifacts 名称/路径/保留时长。
- 运行 Next-web 与 Markdown 内容相关的针对性检查/构建，确认博客可渲染。
- 不在本地伪称 GitHub 执行已验证；实际跨平台 runner 冒烟需在配置推送后手动运行四个 Actions 入口验证。
