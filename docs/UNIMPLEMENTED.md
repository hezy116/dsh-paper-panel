# 未实现 / 尚未验证清单

本文件是**论文阅读面板**（`dsh-paper-panel` + 可选 `dsh-paper-panel-latex`）**唯一**的"没做/没验证"清单。
需求原文见 [`docs/REQUIREMENTS.md`](REQUIREMENTS.md)；`docs/STATUS.md` 只保留实现细节与已知问题。

约定：完成一项就移出本文件（或标注"已实现 @版本"）；每条尽量给出"怎么算验证完成"。

---

## A. 未实现（roadmap）

| # | 功能 | 说明 | 状态 |
|---|---|---|---|
| A2 | 界面文案接入 `locale/*.json` | 文案仍中英硬编码在 `t()` 里，locale 文件只提供插件元信息 | 0.5 计划 |
| A5 | 论文标签、多选/批量操作、自定义排序 | 只有文件夹分类，排序固定按修改时间 | 后续 |
| A7 | 翻译反向（中→英）、选段翻译、术语表/人工校对 | 只有整篇英→中 | 后续 |
| A8 | DOI / Zotero 等导入源 | 只有 arXiv、普通 URL、本地 PDF | 后续 |
| A9 | 扫描件 OCR | 非目标；扫描件只提示正文抽取不到 | 不计划 |
| A10 | 类文件里硬编码的标题 | 如 CVPR 模板的 "Abstract" 保持英文（样式文件不翻译） | 不计划 |
| A11 | 对话接入 DSH 会话（工具/审批/本地执行） | **已放弃**：与"论文占主屏"冲突（原生对话只能占主区），自建完整聊天 UI 维护成本过高 | 不做 |

---

## B. 已实现，但没在真机/真实模型下完整验证

### B1 浏览器交互

| # | 项目 | 备注 |
|---|---|---|
| B1.1 | 设置弹窗：默认值、保存、影响下一轮对话 | clamp/预算已离线 |
| B1.2 | 重命名（论文/文件夹）、新建/删除文件夹、移动弹窗 | `folders-smoke.mjs` |
| B1.3 | 回收站：删除 → 列表 → 恢复（重名自动改名） | `trash-smoke.mjs` |
| B1.4 | 笔记：编辑、收起/展开、复制、点击跳页高亮 | `folders-smoke.mjs` 覆盖编辑 |
| B1.5 | 拖拽 PDF 导入、`input[type=file]` 选文件 | Host 上传路由已离线 |
| B1.6 | 高亮/选区点击空白清空 | 逻辑在 `viewer.jsx` / `index.jsx` |
| B1.7 | 翻译按钮 → 进度 → `中文` 切换 → 译文可选中 | 导出 PDF 文本层已离线证明 |
| B1.8 | `重排` 按钮（复用译文）的实际观感 | Host 侧 `/translate?force=1` 已验证 0 次模型调用 |
| B1.9 | 缩放/滚动的新手感（180ms 防抖 + 拉伸旧位图） | 只能在浏览器里感受 |
| B1.10 | 侧栏文件夹字号/图标（13px / 15px）观感 | 只能看 |
| B1.11 | 右栏思考面板、阶段、停止按钮在真实模型下 | `chat-stream-smoke` 用假模型 |
| B1.12 | 431 修复后的第三问及更长对话 | 假模型已覆盖多轮 |
| B1.13 | 首启向导（首次进入询问论文库目录，选择/跳过都被记住） | **已在 Playwright 里验证**：弹窗出现 → 选默认目录 → 关闭且不再出现 |
| B1.14 | 字体/行距设置（设置弹窗里的中文版排版；留空=沿用扩展默认） | **端到端已验证**：保存 1.35 行距 + 3 级加粗后，重写的 preamble 出现 `linespread=1.35` / `AutoFakeBold=3` 并编译成功（18 页）；`settings-smoke.mjs` 覆盖 clamp/合并，Playwright 覆盖保存与重开 |
| B1.15 | 页码跳转（输入页码 + Enter；越界收敛） | **已在 Playwright 里验证**：输入 5 → 页脚显示 `5 / 13` |
| B1.16 | 对话复制/导出（每条消息复制；导出 Markdown/JSON） | 导出按钮与禁用态已在 Playwright 里验证；有消息后的下载尚未真机点击 |

### B2 入口/网络路径

| # | 项目 | 备注 |
|---|---|---|
| B2.1 | 普通 URL 导入的 `citation_pdf_url` 解析（`importUrl`） | 没有专门测试 |
| B2.2 | arXiv 标题兜底查询 | 本机 arXiv API 对测试 UA 返回 403；abs 页兜底已验证导入标题 |
| B2.3 | 论文目录权限异常、磁盘满、文件被外部删除 | 错误路径未系统测试 |

---

## C. 只在 Windows + MiKTeX 上验证过

| # | 项目 | 备注 |
|---|---|---|
| C1 | TeX Live 环境 | MiKTeX 的 `--enable-installer` 路径不适用；缺包时只报错 |
| C2 | macOS / Linux | 字体查找、路径、沙箱、默认目录都未测 |
| C3 | 非 SimSun 的 `cjkFont`、真实粗体面 `cjkBold` | 只测过默认宋体合成加粗；设置弹窗的覆盖路径也未实测 |
| C4 | 复杂模板 | `figure*`/`table*`、`\include` 多文件、子目录源码、特殊 `.bst` 只覆盖 CVPR 等少数论文 |
| C5 | 超大 PDF（数百页） | 已用 120 页合成 PDF 测过：抽取 625 ms、检索 16 ms（`scripts/perf-smoke.mjs`）；数百页真实论文与滚动内存仍未测 |

---

## D. 发布/工程收尾

| # | 项目 | 状态 |
|---|---|---|
| D1 | `package.json` 的 `repository` / `homepage` | 已完成：两个包都指向 `hezy116/dsh-paper-panel` |
| D2 | GitHub 仓库、`v0.4.0` tag、Release | 已完成：<https://github.com/hezy116/dsh-paper-panel>，tag 推送后 release workflow 成功，两个 `.tgz` 已挂到 Release |
| D3 | npm 发布 | 已完成：`dsh-paper-panel@0.4.0`、`dsh-paper-panel-latex@0.2.0` 已上线，干净 profile 里 `dsh plugin add dsh-paper-panel` 安装并组合成功 |
| D4 | README 面板截图 | 已完成：`docs/screenshot.png` |
| D5 | CI / release workflow 在 GitHub 上真正跑过 | 已完成：main 的 CI 绿；tag 触发的 release 绿 |
| D6 | `awesome-dsh-plugin` 市场条目 PR | 待提交（仓库需满 1 天 + 加 `dsh-plugin` topic）；草稿在 `docs/MARKET-ENTRY.md` |
| D7 | 包名迁移 | 已完成：`dsh-paper-panel` / `dsh-paper-panel-latex` |

---

## E. 性能 / 成本边界（未系统测量）

| # | 项目 | 备注 |
|---|---|---|
| E1 | 100+ 页 PDF 的抽取/滚动/搜索耗时与内存 | 120 页合成 PDF：抽取 625 ms、检索 16 ms；浏览器端连续滚动未测 |
| E2 | 翻译一篇论文的实际 token 成本 | 约 30 次模型调用，未按论文统计 |
| E3 | 长对话（50 轮以上）的上下文压力与压缩行为 | 依赖 DSH compaction，插件侧未验证 |
| E4 | 论文库上千篇时的 `/library` 扫描与搜索 | 400 篇实测 130 ms（`scripts/perf-smoke.mjs`）；上千篇未测 |

---

## 附：测试脚本

```powershell
node scripts/package-check.mjs      # manifest / locale / detail / icon / files / 补丁 / 跨包 import / client.js 新鲜度
node scripts/smoke.mjs              # client artifact + slot registration
node scripts/host-smoke.mjs         # routes + onboard + library + Range + path escape
node scripts/settings-smoke.mjs     # 长度策略 clamp、字体覆盖、模型与 /chat 路由
node scripts/folders-smoke.mjs      # 分类/移动/笔记编辑
node scripts/trash-smoke.mjs        # 回收站
node scripts/upload-smoke.mjs       # 上传
node scripts/search-smoke.mjs       # 全文搜索
node scripts/models-smoke.mjs       # 模型配置
node scripts/chat-stream-smoke.mjs  # SSE 帧
node scripts/chat-context-smoke.mjs # 上下文装配
node scripts/library-smoke.mjs / text-smoke.mjs
node scripts/capability-smoke.mjs / source-translate-smoke.mjs   # 需要 TeX
```
