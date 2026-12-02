# Paper reader

Adds a **论文阅读** entry to the left sidebar with a three-column panel:

- **Library** — every PDF under `libraryDir`, grouped by folder, newest first.
  Papers can be imported by arXiv id/link, by paper URL, by picking a file, or by
  dragging a PDF onto the library column; the folder label (a `~/…` short form)
  and a refresh button sit above the list. Folders are **categories**: `＋`
  creates one (empty folders stay listed), dragging a paper onto a folder header
  — or the row's ➜ action — files it, and the paper's chat and notes move with it.
  Papers and folders can be renamed, empty folders deleted, papers deleted to a
  trash folder and restored, and the search box filters names instantly or
  searches the full text on Enter.
- **Reader** — the selected PDF rendered with pdf.js in one continuous vertical
  scroll (only pages near the viewport are rasterized), with fit-width and
  25–400% zoom (Ctrl+wheel zooms around the pointer), and a real selectable text
  layer. The header carries a page box: type a number and press Enter to jump.
  When a Chinese edition exists, a `原文 / 中文` switch appears here.
- **Chat / Notes** — questions answered from the paper's full text, plus notes
  saved from the current selection.

## First run

The first open against the default folder asks once where the library should
live (keep the default, point at an existing folder, or decide later). The answer
is stored as `onboarded` in `~/.paper-reader/config.json` next to the folder
override, so the prompt never returns; answering does not move any file. The
Host reports both through `/library` and accepts the answer on `POST /onboard`.

## Chat

Each question is sent as one user turn containing the paper text (or an outline
plus retrieved passages for very long papers), the selected passage, the saved
notes, and the earlier conversation as plain text. The answer streams back with
reasoning (when the model produces it), answer text, token usage and a finish
reason, so the panel can show the model's progress instead of a spinner. «停止»
aborts the request; the finished turn is stored beside the library. Every question
and answer has a copy button, and the chat bar exports the conversation as
Markdown or JSON (built in the browser, so an export never rewrites the stored
history).

### Chat models

The chat bar carries a model picker. Its first entry is always **默认（跟随
DSH）**: the route read live from `agentDefaultModel.currentSelection()`, so it
follows whatever the app is configured with. Below it are profiles saved in the
library's `settings.json`:

```json
"models": {
  "activeId": "",
  "profiles": [
    { "id": "m1", "label": "便宜的对话模型", "provider": "deepseek", "model": "deepseek-chat", "reasoningEffort": "low" }
  ]
}
```

Profiles are not API credentials: DSH already owns the configured routes, and the
plugin reads them from the `llm` service (`listProviders`, `listModels`,
`resolveModelInfo`). A profile is only a saved `provider` + `model` + optional
reasoning-effort triple with a label, which means it can never invent an
endpoint. The picker's 「管理模型配置…」 dialog adds/removes profiles.

Routing precedence for a chat turn: **selected profile → plugin `provider`/`model`
config → DSH default**. The reasoning effort follows the same order and is
validated through `resolveModelInfo`.

## Notes

Saving a note stores the selected passage, its page and the user's comment in
`.paper-reader/notes/`. The comment is **Markdown**: the editor shows a live
preview under the text box (same renderer as chat — `marked`, DOMPurify and
KaTeX), and the saved note is rendered the same way in the list. The list is
grouped by page (ascending, newest note first inside a page). A rendered body
taller than 84px collapses behind a fade with an `▸ 展开全文 / ▾ 收起` toggle; the
body is collapsed by default and the toggle only appears when the body actually
overflows. Each note copies its comment as Markdown, can be **edited in place**
(`✎`, `POST /notes/edit`; page and quote stay) and deleted; clicking the quote
jumps to the page and highlights the passage, and clicking anywhere outside a note
card clears that highlight. A click that collapses the text selection clears the
passage kept for the next question or note. Every question also carries the
paper's notes as a `<notes>` block, capped by the `notesChars` setting.

## Search

The library search box filters loaded names instantly. Enter (or `全文`) also
searches the extracted text through `/search`: one extraction per PDF is cached,
the walk stops at 60 results, 6 hits per paper, one hit per page, or 8 seconds,
and a hit opens the paper at its page.

## Translation (optional bundle)

The Chinese edition lives in a **separate bundle**, `dsh-paper-panel-latex`,
because it needs a local TeX installation the core must not require. The core
routes look up the `paperReaderTranslation` service on every request and delegate
to it; when the bundle is absent the panel says
`翻译扩展未安装：中文版需要 LaTeX…` and everything else keeps working.

There is exactly one engine: the paper's LaTeX source is translated and
recompiled, so the edition keeps the authors' own two-column layout, figures,
equation numbering, clickable citations and page count. There is no text re-flow
fallback.

**The button appears only when a translation is guaranteed to run on a compilable
source.** `/capability` answers, cheapest first:

| check | refusal |
|---|---|
| the translation bundle is installed | `no-extension` |
| arXiv id known (metadata → source URL → file name → arXiv title search) | `no-arxiv` |
| `xelatex` found and runs | `no-tex`, `no-tex-run` |
| `ctex` installed (`kpsewhich ctex.sty`) | `no-ctex` |
| e-print downloadable and containing a main `.tex` | `no-source`, `no-main`, `network` |
| the untouched source compiled here once | `compile-failed` (retryable) |

The trial compile runs in the background on the first selection of a paper (the
endpoint answers `probing` and the panel polls) and is cached as
`source/<id>/compile-ok.json`; a failure is cached with the compiler's own
message and shown instead of the button. The panel shows `无法翻译：<reason>`
with the full message and LaTeX log excerpts in the tooltip, plus a `↻` retry
when the failure could be transient. `/translate` refuses with the same reason
(409) unless it is an explicit retry.

The job downloads `arxiv.org/e-print/<id>`, rewrites every included `.tex` file
(prose becomes paragraphs with numbered placeholders for math, citations,
labels, code and figures; markup is restored from the original bytes), injects
`ctex` + a Song typeface, runs BibTeX and re-runs XeLaTeX until references
settle. If the translated source fails to compile, the untouched source is
compiled once more to distinguish "this paper does not compile" from "our
rewrite broke it". Exports are cached beside the library; `↻` next to
`原文 / 中文` drops the paragraph cache and translates again.

Compiler warnings are shown as a `⚠ n` chip next to `原文 / 中文`.

### Typesetting overrides

The ⚙ dialog also edits the Chinese edition's typography: body font, an optional
bold face, the synthetic emboldening amount and the leading ratio. The values
live in the library's `settings.json` beside the chat policy:

```json
"font": { "family": "", "bold": "", "boldFactor": 0, "linespread": 0 }
```

An empty string or zero means "leave the bundle's own row config alone", so the
core never has to know what a good Song setting is. `/translate` forwards the
filled values to the `paperReaderTranslation` service, and they win over the
`latex` row for that run — retune without restarting anything, then press `重排`
to recompile the existing translation with the new settings.

Known cosmetic limitation: labels a document class hard-codes inside its own
`.sty`/`.cls` (the CVPR template prints “Abstract” literally) stay English,
because style files are never translated.

## Configuration

Core row (`cordis.patch.yml`):

| Field | Meaning |
|---|---|
| `libraryDir` | Folder scanned for `.pdf` files. Empty falls back to `<home>/Documents/DSH Papers`; the ⚙ dialog stores a different folder in `~/.paper-reader/config.json`, and this row wins over both. |
| `provider` / `model` | Chat override; empty follows the chat-bar profile and then the DSH default. |
| `reasoningEffort` | Override the thinking effort; an effort the model does not expose falls back to that model's default. |

Chinese-edition row (`latex/cordis.patch.yml`):

| Field | Meaning |
|---|---|
| `texPath` | Absolute path to `xelatex` when it is not on `PATH` and not in a standard MiKTeX/TeX Live location. |
| `cjkFont` | CJK body font family for the compiled edition (default `SimSun`). Bold is emboldened from the same face; `cjkBold` names a real bold face instead, and `cjkBoldFactor` sets the synthetic amount. |
| `cjkLinespread` | Leading ratio (default `1.2`); `1.3` (ctex's default) reads airier than the original paper. |

TeX is not bundled and not required by the core. After changing a field, restart
the plugin row (or the app) so the Host half picks it up.
