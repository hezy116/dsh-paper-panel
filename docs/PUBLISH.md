# 发布 0.4.0

本文件只写"发布这一步"要做什么；功能与测试见 [`STATUS.md`](STATUS.md)、[`UNIMPLEMENTED.md`](UNIMPLEMENTED.md)。

## 先弄清三样东西

| 名词 | 是什么 | 谁需要 |
|---|---|---|
| **npm** | JavaScript 的公共包仓库。`npm publish` 把包传上去，用户就能用 `dsh plugin add dsh-paper-panel` 安装 | 一个 npm 账号（免费） |
| **tarball** | `npm pack` 生成的 `.tgz` 压缩包，内容与 npm 包完全一样，可离线分发/挂 GitHub Release | 不需要账号 |
| **市场** | `dshmarket` 读的是策展列表 `awesome-dsh-plugin`；收录 = 往那个仓库提一条 PR | 一个 GitHub 账号 |

本次已经生成好两个 tarball（在 `dist/`）：

- `dist/dsh-paper-panel-0.4.0.tgz`
- `dist/dsh-paper-panel-latex-0.2.0.tgz`

## 1. 发布到 npm（已完成）

`dsh-paper-panel@0.4.0` 与 `dsh-paper-panel-latex@0.2.0` 已发布，`dist-tags.latest` 均指向这两个版本，tarball 可下载，国内镜像也已同步；在干净 profile 里 `dsh plugin add dsh-paper-panel` 验证过安装与组合。

重新打包（`dist/` 不进 git，旧的包可能缺少最新元数据）：

```powershell
npm run build
npm pack --pack-destination dist
npm pack --pack-destination dist ./latex
```

发布（账号开了 2FA，必须用勾选 Bypass 2FA 的 granular token）：

```powershell
$env:NPM_TOKEN = 'npm_…'
npm publish ./dist/dsh-paper-panel-0.4.0.tgz --//registry.npmjs.org/:_authToken=$env:NPM_TOKEN
npm publish ./dist/dsh-paper-panel-latex-0.2.0.tgz --//registry.npmjs.org/:_authToken=$env:NPM_TOKEN
```

路径前的 `./` 不能省：少了它 npm 会把 `dist/...` 当成 git 包去解析。新包名第一次发布后 registry 可能只显示 `0.0.0-stage` 占位，等一两分钟或重发同一版本即可挂上真实版本。token 用完请到 npm 的 Access Tokens 页面删除（revoke）。

如果 `dsh-paper-panel` 已被别人占用，`npm publish` 会拒绝；那就换一个名字（改 `package.json` 的 `name` 后重新 `npm pack`）。

没有 npm 账号也能发布，见第 3 节的 "只用 GitHub"。

## 2. GitHub 仓库

已完成：代码、`v0.4.0` tag 和 Release 都在 <https://github.com/hezy116/dsh-paper-panel>。
推送 tag 触发的 `.github/workflows/release.yml` 已跑绿，两个 `.tgz` 挂在 Release 上：

- <https://github.com/hezy116/dsh-paper-panel/releases/download/v0.4.0/dsh-paper-panel-0.4.0.tgz>
- <https://github.com/hezy116/dsh-paper-panel/releases/download/v0.4.0/dsh-paper-panel-latex-0.2.0.tgz>

以后发新版本：改版本号、提交、`git tag vX.Y.Z`、`git push origin vX.Y.Z`。

如果想让 CI 顺带发 npm，在仓库 Secrets 里加 `NPM_TOKEN`（npm 网站 → Access Tokens → Granular token，勾选 publish）；不配就只出 Release 附件，npm 仍需手动发。

## 3. 上架 dshmarket（插件市场）

市场不接收"上传"，它读的是策展列表 `awesome-dsh-plugin`。投稿方式是**加一个 YAML 文件**：

1. Fork <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin>；
2. 新建 `data/plugins/<owner>__dsh-paper-panel.yml`（文件名必须与 `url` 推出的 slug 一致）：

   ```yaml
   url: https://github.com/<你的用户名>/dsh-paper-panel
   name: <你的用户名>/dsh-paper-panel
   category: ui
   description:
     en: A three-column paper reader for DeepSeek Harness with a PDF text layer, full-text search, per-paper chat with copy/export, page-marked notes, and an optional LaTeX-recompiled Chinese edition.
     zh: DeepSeek Harness 的三栏论文阅读器：PDF 文本层、全文检索、按论文的对话（可复制/导出）、按页笔记，以及可选的 LaTeX 重编译中文版。
   ```

3. 提 PR（一个 PR 最多 3 条）。合并后 dshmarket 的 Discover 会自动出现，它和 dshmarket.com、awesome-dsh-plugin.com 共用这份目录。

硬性条件（CI 直接检查）：仓库声明了 `dsh.bundle`（已有）、**仓库创建满 1 天**、仓库加了 `dsh-plugin` topic、YAML 文件名与内容格式正确。所以 GitHub 仓库建好后，最早第二天再提 PR。

**只用 GitHub、不发 npm**：条目照常收录，安装走仓库源码；如果仓库无法从源码安装，需要把 tarball 挂到 Release 并在条目里写 `tarball:`。我们要发 npm，所以不需要。

投稿内容的完整草稿在 [`MARKET-ENTRY.md`](MARKET-ENTRY.md)。

## 4. 发布前最后一分钟

```powershell
node scripts/package-check.mjs
node scripts/smoke.mjs
node scripts/host-smoke.mjs
node scripts/settings-smoke.mjs
```

四条都绿再发。`scripts/ui-smoke.mjs` 需要单独起 `dsh web` 测试实例（见 STATUS），不属于发布门禁。
