# 市场条目（提交用）

dshmarket 读的是策展列表 `awesome-dsh-plugin/awesome-dsh-plugin`。投稿方式是**加一个 YAML 文件**（不是改 README，README 由脚本生成）：

- 路径：`data/plugins/<owner>__<repo>.yml`
- 文件名必须与 `url` 推出的 slug 一致（例如 `owner__dsh-paper-panel.yml`）
- 一个 PR 最多 3 条；CI 会检查 `dsh.bundle`、仓库年龄（≥1 天）、格式、`dsh-plugin` topic

## 条目内容

把 `<YOUR-GITHUB>` 换成你的用户名，仓库名用 `dsh-paper-panel`：

```yaml
url: https://github.com/<YOUR-GITHUB>/dsh-paper-panel
name: <YOUR-GITHUB>/dsh-paper-panel
category: ui
icon: https://raw.githubusercontent.com/<YOUR-GITHUB>/dsh-paper-panel/main/assets/icon-180.png
description:
  en: A three-column paper reader for DeepSeek Harness with a PDF text layer, full-text search, per-paper chat with copy/export, page-marked notes, and an optional LaTeX-recompiled Chinese edition.
  zh: DeepSeek Harness 的三栏论文阅读器：PDF 文本层、全文检索、按论文的对话（可复制/导出）、按页笔记，以及可选的 LaTeX 重编译中文版。
```

图标文件已经在仓库里：`assets/icon-180.png`（由 `icon.svg` 渲染成 180×180 的位图，市场只收 GitHub 托管的位图）。

说明：

- `category: ui` 是 "UI Enhancements"；如果维护者觉得 `docs`（Docs & Rendering）更贴切，他们会直接改，不会打回。
- 描述只写功能、不写营销词；这句话里的每一项都能在仓库里核对到。
- 不发 npm 也能收录；发了 npm（`package.json` 的 `repository` 指回这个仓库）市场会显示下载量。
- 图标可选：需要一张 **GitHub 托管的位图**（png/jpg/webp）。不写就回退到你的 GitHub 头像。
- 截图已经声明在本仓库的 `screenshots.json`（`docs/screenshot.png`），市场会读它。

## 提交前检查

1. 仓库已创建 ≥ 1 天（CI 硬性检查）；
2. 仓库加了 `dsh-plugin` topic；
3. 根目录 `package.json` 有 `dsh.bundle`（已有）；
4. `npm publish` 后（如果发）确认 `registry.npmjs.org/dsh-paper-panel` 的 `dist-tags.latest` 是 `0.4.0` 且 `dist.tarball` 能下载——刚发布时可能只有 `0.0.0-stage` 占位，稍等再提交；
5. 在干净 profile 里真的装一遍：`dsh plugin --profile <name> add dsh-paper-panel`。

## PR 内容

标题：`Add dsh-paper-panel`

正文一句话说明它做什么、附仓库地址与截图；只加 `data/plugins/<owner>__dsh-paper-panel.yml` 一个文件。
