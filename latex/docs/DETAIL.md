# Chinese edition (optional extension)

`dsh-paper-panel-latex` is the optional half of **论文阅读 / Paper reader**. It
turns an arXiv paper into a Chinese edition by translating its LaTeX source and
recompiling it with XeLaTeX, so the result keeps the authors' own layout, figures,
equation numbering, clickable citations and page count. The core plugin works
without it; installing it adds a `翻译` button to papers it can actually compile.

## Requirements

- **MiKTeX or TeX Live** with `xelatex` and the `ctex` package. MiKTeX is asked to
  install missing packages on demand; TeX Live needs them installed already.
- A Song typeface. The default body font is `SimSun` (宋体); `cjkFont` in the
  plugin row overrides it. Bold uses the same Song face with synthetic
  emboldening (`cjkBoldFactor`, default `2`) rather than substituting a Hei face,
  so inline emphasis keeps the body typeface. `cjkBold` names a real bold face if
  the user has one.
- Network access to `arxiv.org` for the paper's e-print and to the model API for
  the translation itself.

Nothing is bundled with the plugin: TeX and fonts come from the machine.

## What the reader shows

The button only appears when every check passes:

| check | why it can fail |
|---|---|
| arXiv id known (metadata, link, file name, or an arXiv title search) | the paper was copied in from disk and its title matches nothing |
| `xelatex --version` runs | TeX is not installed, or `texPath` points at nothing |
| `kpsewhich ctex.sty` succeeds | a minimal TeX installation without CJK support |
| the e-print downloads and contains a main `.tex` | the authors submitted PDF only |
| **the untouched source compiles once**, with this machine's TeX | the paper uses packages or class files that this installation cannot provide |

When a check fails, the panel shows `无法翻译：<reason>` in place of the button,
with the full message (and LaTeX log excerpts) in the tooltip. Network blips and
compile failures keep a retry action.

That last check is the promise behind the button: the exact source package has
already been compiled here, so pressing `翻译` does not gamble on whether the TeX
installation is complete. The compile runs once per paper and is cached in
`.paper-reader/source/<id>/compile-ok.json`.

## How the translation works

1. `arxiv.org/e-print/<id>` is unpacked into `.paper-reader/source/<id>/files`.
2. A TeX scanner splits every included `.tex` file into untouched markup and prose
   paragraphs. Math, `\cite`, `\ref`, `\label`, `\includegraphics`, verbatim code
   and figure environments become numbered placeholders `⟦0⟧`.
3. The model translates one paragraph at a time (batched, cached by paragraph
   hash); markup is restored from the original bytes, so the model can only move
   text. A paragraph whose placeholders come back damaged is retried alone, then
   left in English.
4. `ctex` + the Song font are injected after `\documentclass`: body Song, bold
   emboldened from Song, leading `1.2` (so the page count stays close to the
   original), the bibliography is run through BibTeX, and XeLaTeX runs until
   cross-references settle.
5. If the translated source fails to compile, the untouched source is compiled
   again to tell "this paper does not compile" from "our rewrite broke it".

## Caching

Everything lives beside the library:

| path | content |
|---|---|
| `.paper-reader/source/<id>/files/` | unpacked e-print |
| `.paper-reader/source/<id>/units.json` | paragraph translations (resumable) |
| `.paper-reader/source/<id>/work/` | translated sources and compiled PDF |
| `.paper-reader/source/<id>/compile-ok.json` / `compile-failed.json` | trial-compile result |
| `.paper-reader/translation/<key>.pdf` + `.meta.json` | the edition the reader toggles |

Deleting `source/<id>/` forces a fresh fetch and a fresh trial compile.

## Configuration

| Field | Meaning |
|---|---|
| `texPath` | Absolute path to `xelatex` when it is not on `PATH` and not in a standard MiKTeX/TeX Live location. |
| `cjkFont` | CJK body font family (default `SimSun`). Bold is emboldened from the same face by default. |
| `cjkBold` / `cjkBoldFactor` | Name a real bold face, or set the synthetic emboldening amount (default `2`). |
| `cjkLinespread` | Leading ratio (default `1.2`; `1.3` is ctex's default and reads airier than the original). |

## Known limitation

Labels that a document class hard-codes inside its own `.sty`/`.cls` — for
example the CVPR template prints “Abstract” literally — stay English, because
style files are never translated.
