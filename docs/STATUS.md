# 当前状态（供续接开发）

## 已完成

- bundle：`package.json` / `cordis.patch.yml` / `index.js`（Host）/ `client.js`（浏览器，esbuild 构建）
- 入口：`sidebar.panellist` + `main` 键 `paper-reader`
- 界面：三栏；左右栏可拖拽调宽、可折叠，宽度与折叠状态存 localStorage
- 图标：内联 SVG（`Icon` 组件，stroke 用 `currentColor`，只取主题 token），设置 / 回收站 / 刷新 三个按钮移到底部工具栏（`.pr-foot`，图标 + 文字，顶部有分隔线），顶部标题栏只留收起按钮；论文行的重命名/删除、文件夹重命名、左右栏收起也都换成 SVG 图标
- 阅读器：连续滚动 + 按需渲染、适宽/25–400%、Ctrl+滚轮按鼠标锚点缩放、文本层选区；**缩放防抖**——滚轮缩放时先按新尺寸拉伸旧位图（立即响应），文本层暂时隐藏，停手 180ms 后才重新栅格化（canvas + 文本层），并且画布像素上限约 16MP（400% 时自动降 dpr），避免连续缩放时反复重绘卡顿
- 导入：arXiv 编号/链接、普通链接（`/import`）、本地 PDF 上传（`POST /upload`，走 `connection.fetch`），自动刷新列表；左栏支持**拖拽 PDF 文件**（`onDragOver`/`onDrop`，非 PDF 或拖到别处不会跳转页面）
- 对话：每篇独立历史、`/chat` SSE 流式（POST JSON body，避免长选区触发 HTTP 431）、选区注入、Markdown + KaTeX 渲染
- 对话过程可见：`/chat` 逐帧转发 `phase`（读取论文 / 思考 / 生成）、`meta`（模型、页数、上下文 token、思考强度）、`reasoning`（思考文本）、`delta`、`usage`、`done`；右栏实时显示「思考过程」面板（生成开始时自动收起）、阶段与用时、结束后显示模型/页数/上下文/耗时/tokens；支持「停止」中断；思考过程随对话历史一同保存。思考强度取自 DSH 默认选择（`agentDefaultModel.currentSelection().reasoningEffort`），先经 `resolveModelInfo` 确认该模型支持，不支持则回退模型默认
- 多轮对话：历史以纯文本 `<conversation-so-far>` 放入**同一条 user 消息**，从不回放 assistant Message（回放缺少 `source` 元数据会导致第二个问题起全部失败）
- 对话模型配置：对话栏有模型选择按钮，首项固定为「默认（跟随 DSH）」（每次请求实时读 `agentDefaultModel.currentSelection()`），下面是在 `settings.json` 里保存的多套配置（provider + model + 可选思考强度 + 标签）；「管理模型配置…」弹窗可增删，接口与模型候选来自 `llm.listProviders()` / `llm.listModels()`，思考强度来自 `resolveModelInfo` 的 efforts（`/models` GET/POST）。路由优先级：选中配置 → 插件 config 的 provider/model → DSH 默认；思考强度同样按此顺序并经 `resolveModelInfo` 校验。**翻译仍用 config/默认模型**（整篇成本是另一个决策）
- 翻译（**可选扩展包**）：核心插件不含 LaTeX 代码。中文版由 `latex/` 目录里的第二个 bundle `dsh-paper-panel-latex` 提供，它 `ctx.provide('paperReaderTranslation', api)`；核心的 `/capability`、`/translation`、`/translate`、`/translated` 每次请求都 `ctx.get` 这个服务并转发，服务缺失时显示「翻译扩展未安装：中文版需要 LaTeX…」，核心其余功能不受影响
  - **能否编译的判断**（扩展内 `latex/src/capability.js`）：扩展是否安装 → arXiv 编号（元数据 → sourceUrl → 文件名 → 按标题查 arXiv）→ `xelatex` 是否存在并能运行 → `kpsewhich ctex.sty` → e-print 能否下载且含主 tex → **原文试编译**。任一不满足就不显示翻译键，改为 `无法翻译：<原因>`（悬停给出完整原因与 LaTeX 日志片段），网络/编译失败可 `↻` 重试；`/translate` 对同一原因返回 409，只有显式 `force=1` 才绕过
  - **试编译（保证「显示就一定编得过」）**：首次选中论文时 `/capability` 返回 `probing` 并在后台用原文编译一次，面板每 2.5s 轮询；成功写 `source/<id>/compile-ok.json`（记录 engine + main，之后秒开），失败写 `compile-failed.json` 并显示编译器原文。编译失败时再多编一次原文，区分「这份源码本身无法编译」与「翻译后的源码无法编译」
  - 翻译任务：`arxiv.org/e-print/<id>` → 解包（tar.gz / tar / zip / 单文件）→ `latex/src/tex.js` 切成「原样字节 + 段落」，数学/`\cite`/`\ref`/`\label`/`\includegraphics`/verbatim/图片环境变占位符 `⟦n⟧`；段落按 `<<<n>>>` 分批（约 30 次调用/篇）、按段落哈希缓存 `source/<id>/units.json`；回填后注入 `ctex` + 宋体，MiKTeX 缺包自动装，按需跑 BibTeX 并重跑到交叉引用稳定
  - **中文字体与行距**：正文宋体；加粗用同一宋体做合成加粗（`AutoFakeBold=2`），不再换成黑体，所以 `\textbf` 与标题和正文同一字形；斜体不再映射楷体，摘要与正文一致；CJK 行距用 ctex `linespread=1.2`（默认 1.3 会让版面明显变空、两栏排版时把引言挤到下一页并留大片空白，1.2 后页数与原文一致、引言回到第 1 页）。可用扩展行配置 `cjkFont` / `cjkBold` / `cjkBoldFactor` / `cjkLinespread` 覆盖
  - 阅读器头部 `原文 / 中文` 旁有 `重排`（`force=1`，复用已有译文只重新排版编译）和 `↻`（`force=1&fresh=1`，清空段落缓存重译）；编译告警以 `⚠ n` 显示
  - 细节见 `latex/src/{eprint,tex,units,compile,capability,pipeline,jobs}.js`
- 笔记：选区 + 页码 + 备注，存 `.paper-reader/notes/`（`/notes/add` 走 POST body），右栏列表、编辑与删除；**点击笔记条目跳转到对应页并在文本层高亮**（`applyHighlight`），点击卡片以外的空白或另一条笔记后高亮立即消失
  - **按页分组**：右栏按页码升序分组，组头显示「第 N 页」与条数，组内按保存时间新→旧
  - **笔记进入对话上下文**：`/chat` 把该论文的笔记以 `<notes>` 注入（`[p.N] "选区" — 备注`，新→旧），总量受设置项「笔记上下文（字符）」限制（默认 2000，Host 端 clamp），单条截断 600/800 字符
  - 备注支持 **Markdown**：输入框下方「实时预览」按 `renderMarkdown`（marked + DOMPurify + KaTeX，与对话同一套）边打边渲染，空内容时显示语法提示
  - 列表里的备注按 Markdown 渲染且**默认收起**（超过 84px 折叠并带渐隐遮罩，出现「▸ 展开全文 / ▾ 收起」）；正文测量用 `scrollHeight`
  - **编辑**：卡片上的 ✎ 打开就地编辑（textarea + 实时预览 + 保存/取消，Esc 取消），`POST /notes/edit` 只改 Markdown 正文，页码与选区不变；保存后列表就地更新
  - 每条笔记有「复制」（拷贝备注 Markdown 原文，备注为空时复制选区原文，`navigator.clipboard` 失败回退隐藏 textarea）与「×」删除；保存/编辑/删除失败会就地显示错误
- 全文搜索：`/search?q=` 用已抽取的正文（`text.js` 缓存）跨论文检索，每篇最多 6 处、每页 1 处，结果上限 60 条或 8 秒预算，超出标记 `truncated`；左栏搜索框按 Enter 或「全文」按钮触发，命中列表显示 `论文 · p.N` 与上下文片段，点击即打开该论文并跳到该页
- 文档管理 / 分类：左栏按目录分组，组头（文件夹图标 15px、标题 13px/600、篇数 12px）有「未分类 / 文件夹名 + 篇数」；**新建文件夹**（标题栏 ＋，`POST /folders`，`/` 建子目录，空文件夹也留在列表里）、**把论文拖到组头即归类**（或行内 ➜ 选择目标文件夹 / 新建并移动，`POST /move`，聊天与笔记随文件一起迁移，`library.json` 显示名一起搬）、**重命名**（论文与文件夹，就地弹窗，`/rename`）、**删除空文件夹**（`POST /folders/delete`，非空会拒绝）、× 删除到回收站（`/delete` → `.paper-reader/trash/`）、回收站弹窗恢复（`/trash`、`/restore`，重名自动改名）。重命名/删除用面板自己的弹窗，不再依赖 Electron 不支持的 `window.prompt`/`confirm`
- 论文库目录：侧栏显示的是 `~/…` 形式的短路径（悬停看绝对路径），点击打开设置；**默认 `<home>/Documents/DSH Papers`**，设置里可直接改目录（`/library-dir`），选择存在 `~/.paper-reader/config.json`，换目录后列表立即刷新、不移动文件；插件行 config 里的 `libraryDir` 优先级最高
- 设置：左栏 ⚙ 打开设置弹窗；长度策略（选区上限、回放轮数/总字符/单轮字符、全文上下文预算）存 `.paper-reader/settings.json`，Host 端 clamp 后生效（`/settings`）
- **首次运行向导**：第一次打开且论文库仍是默认目录时，弹窗询问论文库位置（沿用默认 / 指到已有目录 / 稍后）；答案写进 `~/.paper-reader/config.json` 的 `onboarded`，之后不再打扰；选目录不会移动任何文件
- **页码跳转**：阅读器头部有页码输入框，输入后 Enter（或失焦）跳到该页，越界自动收敛；Esc 取消编辑
- **中文版排版设置**：设置弹窗可改正文字体、加粗字体、合成加粗强度、行距；留空/0 表示沿用 LaTeX 扩展自己的配置；每次 `/translate` 随请求下发，覆盖扩展行 config
- **对话复制/导出**：每条提问与回答都有复制按钮（悬停显示）；对话栏右上角可导出 Markdown 或 JSON（浏览器内生成，不落盘）
- 长度边界由设置决定：默认选区 6000 字符、历史 8 轮/7000 字符/单轮 1200、论文上下文 42000 tokens（超出转检索）
- Host 模块（核心）：`src/host/{text,library,chat,models,search,notes,settings,trash,boot-trace}.js`
- 可选扩展包：`latex/`（`dsh-paper-panel-latex`），`latex/index.js` 只做 `ctx.provide`，实现在 `latex/src/{eprint,tex,units,compile,capability,pipeline,jobs}.js`，不 import 核心任何文件（`scripts/package-check.mjs` 会检查）
- 发布：`README.md`、`docs/INSTALL.md`、`CHANGELOG.md`、`LICENSE`（两包各一份）、`.gitignore`、`.github/workflows/{ci,release}.yml`、`scripts/package-check.mjs`（校验 manifest / locale / detail 文档 / 图标 / `files` 白名单 / 补丁行 / 不跨包 import / client.js 是否比源码新）

## 未完成 / 需要真机验证

统一维护在 [`docs/UNIMPLEMENTED.md`](UNIMPLEMENTED.md)——唯一清单：A 未实现、B 已实现未验证、C 平台未验证、D 发布收尾、E 性能边界。本节不再重复。

（Agent 对话一项目前**已放弃**，原因见 UNIMPLEMENTED 的 A11。）

## 已知问题 / 注意

- 连接诊断：连接失败时右栏错误信息会带上每个载体的 HTTP 状态（如 `/api/paper-reader/ping → 404`）；`apply()` 每次挂载都会往 `<libraryDir>/.paper-reader/host.log` 与 `%TEMP%/dsh-paper-panel-boot.log` 追加启动记录，路由注册失败也会写进去。面板有「重试连接」，且启动阶段会自动重试两次，失败不再被缓存。
- **启动顺序**：Web 载体（`connection` / `webServer`）可能在本插件之后才由其它行提供，因此路由注册改为「等服务」：`ctx.inject([...])` + `internal/service` 监听 + 200ms…12s 退避重试；`ctx.get()` 只在 try/catch 里读（Cordis 里访问未提供服务的**属性**会抛错）。
- 翻译链路已按需 `import()`；其自身失败只会让该论文显示「无法翻译：<原因>」，不影响论文库/阅读/对话。
- `libraryDir` 发布包里留空（默认 `<home>/Documents/DSH Papers`）；本机通过 `~/.paper-reader/config.json` 指到 `C:\Users\T14\Desktop\Papers`，面板设置里可改。优先级：插件行 config > 该文件 > 默认目录。
- 编译期依赖：`xelatex` + `ctex` + 宋体。MiKTeX 用 `--enable-installer` 自动装缺失宏包；TeX Live 不加该参数。源码链路 87 段 / 约 30 次模型调用。
- 字体/行距改动只影响新生成的中文版；已有的 `.paper-reader/translation/*.pdf` 不会自动重建，需要点一次 `重排`（复用译文，只重新排版编译）。
- 源码翻译的产物都在 `.paper-reader/source/<id>/`（`files/` 原始包、`units.json` 段落缓存、`work/` 编译目录、`baseline/` 翻译失败后的原文编译、`probe/` 试编译目录、`build.log` 最近一次日志、`compile-ok.json` / `compile-failed.json` 试编译结论），删掉即可强制重来。
- `选中论文时就会执行 /capability`：为了如实回答"能不能编译"，它会下载并缓存该论文的源码包（几百 KB～几 MB），然后**用原文试编译一次**（首次 30–60 秒，结果缓存到 `compile-ok.json` 后秒开；离线时显示网络错误并可重试）。`probing` 不写缓存，面板轮询到结论为止。
- 试编译的代价：每篇论文第一次选中会占用 CPU 编译一次；这是"显示翻译键就一定编得过"的保证来源。
- pdf.js worker 以 Blob URL 内联；换构建链注意体积（client.js ~3.2 MB，含 KaTeX 字体）。
- 构建：`node scripts/gen-worker.mjs`、`scripts/gen-katex.mjs`、esbuild CLI、`scripts/wrap.mjs`；`build.mjs` 串起同一流程（沙箱内直接跑会因 spawn EPERM，需分步执行）。
- 沙箱里 `child_process` 捕获输出会 EPERM，测试脚本需逐个直接 `node` 运行。
- 发布仍需人工完成的步骤见 [`docs/UNIMPLEMENTED.md`](UNIMPLEMENTED.md) 的 D 节。

## 快速验证

```powershell
node --check index.js
node --check latex/index.js
node scripts/package-check.mjs     # 两个 bundle 的 manifest / locale / detail / icon / files / 补丁 / 跨包 import / client.js 新鲜度
node scripts/smoke.mjs            # client artifact + slot registration
node scripts/host-smoke.mjs       # routes + /onboard + library + Range + path escape + no-extension 回复
node scripts/chat-stream-smoke.mjs # SSE frames, reasoning, usage, follow-up turn
node scripts/chat-context-smoke.mjs # context assembly, BM25, one-turn history, notes block
node scripts/models-smoke.mjs      # 模型配置：默认跟随 DSH、保存/启用、/chat 路由切换、脏数据清理
node scripts/search-smoke.mjs      # 全文搜索：命中/片段/每页 1 处/短查询不扫库
node scripts/capability-smoke.mjs  # 能否翻译：试编译 probing→ready / no-arxiv / compile-failed，409 拒绝（需 TeX + 已缓存源码）
node scripts/compile-failure-smoke.mjs # 源码本身编译失败 -> 记录原因 -> capability 拦下并允许重试（需 TeX）
node scripts/source-translate-smoke.mjs # 试编译 -> 翻译 -> 带字体覆盖的 xelatex -> 约 17–18 页中文 PDF（需 TeX）
node scripts/arxiv-lookup-smoke.mjs      # 无元数据时按标题查 arXiv 编号（需联网）
node scripts/tex-smoke.mjs ".paper-reader/source/2512.01643/files" # TeX 扫描无损往返
node scripts/pipeline-smoke.mjs <库目录> 2512.01643 # 假模型跑通整条源码链路
node scripts/source-smoke.mjs <库目录> 2512.01643  # 下载/解包/主文件发现
node scripts/upload-smoke.mjs      # POST upload, name collision, rejects
node scripts/settings-smoke.mjs    # clamp、字体覆盖、模型与 /chat 路由
node scripts/trash-smoke.mjs       # delete -> trash manifest -> restore (collision)
node scripts/folders-smoke.mjs     # 分类文件夹/移动/笔记编辑/删除/短路径标签
node scripts/text-smoke.mjs
node scripts/library-smoke.mjs
node scripts/perf-smoke.mjs         # 120 页 PDF 抽取/检索 + 400 篇库扫描耗时
```

浏览器验证（Playwright 驱动真实 DSH Web UI，需要单独起一个 `dsh web` 测试实例）：

```powershell
# 一次性：建测试 profile 并装当前目录（pnpm 由 DSH 运行时提供）
#   dsh plugin --profile paneltest add file:<仓库路径>
#   dsh --profile paneltest --no-open --port 52210        # 记住打印出的 ?token=…
# 每轮重跑前先删掉隔离 home 里的首启答案，否则弹窗不会出现：
#   Remove-Item <测试 home>\.paper-reader\config.json
$env:DSH_WEB_URL='http://127.0.0.1:52210/?token=…'
$env:DSH_UI_HOME='<测试 home>'      # 脚本会清掉该 home 的 config，供下一次启动使用
node scripts/ui-smoke.mjs
```

它会确认：首启向导、论文列表、页码跳转、设置里的字体/行距字段、对话导出按钮。
测试实例用的是隔离的 `USERPROFILE`（临时目录），不碰真实论文库；截图写到 `.tools/`。

生命周期测试（模拟「载体晚于插件出现」，需要 Electron 运行时）：

```powershell
$env:ELECTRON_RUN_AS_NODE='1'; & 'C:\Users\T14\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe' --expose-internals "$PWD\scripts\host-lifecycle-smoke.mjs"
```
