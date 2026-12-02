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

## 1. 发布到 npm（需要你的账号，一次）

```powershell
npm login          # 浏览器里登录，然后回车回到终端
npm whoami         # 确认登录的是你
npm publish dist/dsh-paper-panel-0.4.0.tgz
npm publish dist/dsh-paper-panel-latex-0.2.0.tgz
```

如果 `dsh-paper-panel` 已被别人占用，`npm publish` 会拒绝；那就换一个名字（改 `package.json` 的 `name` 后重新 `npm pack`）。

没有 npm 账号也能发布，见第 3 节的 "只用 GitHub"。

## 2. GitHub 仓库

本地已经 `git init` 并提交好了（分支 `main`）。在 GitHub 上新建一个**空**仓库（不要勾选 README），然后：

```powershell
git remote add origin https://github.com/<你的用户名>/dsh-paper-panel.git
git push -u origin main
git tag v0.4.0
git push --tags
```

推送 tag 会触发 `.github/workflows/release.yml`：它构建、校验、打出两个 tarball 并挂到 Release 上。

如果想让 CI 顺带发 npm，在仓库 Secrets 里加 `NPM_TOKEN`（npm 网站 → Access Tokens → Granular token，勾选 publish）；不配就只出 Release 附件，npm 仍需手动发。

## 3. 上架 dshmarket（插件市场）

市场不接收"上传"，它读的是策展列表：

1. Fork <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin>；
2. 在列表里加一条：插件名、一句话描述、仓库 URL、npm 包名（或 Release tarball 链接）、分类；
3. 提 PR。合并后 dshmarket 的 Discover 会自动出现（它和 dshmarket.com、awesome-dsh-plugin.com 共用这份目录）；
4. 安装只允许列表里列出的源，所以这一步是必须的。

**只用 GitHub、不发 npm**：把 Release 里的 `dsh-paper-panel-0.4.0.tgz` 链接作为安装源填进 PR 条目即可，代价是用户不能 `dsh plugin add` 自动更新。

## 4. 发布前最后一分钟

```powershell
node scripts/package-check.mjs
node scripts/smoke.mjs
node scripts/host-smoke.mjs
node scripts/settings-smoke.mjs
```

四条都绿再发。`scripts/ui-smoke.mjs` 需要单独起 `dsh web` 测试实例（见 STATUS），不属于发布门禁。
