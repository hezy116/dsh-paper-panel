# Install

The project is two bundles. Install the core first; the Chinese edition is an
optional second bundle because it needs a local LaTeX installation.

| Package | Contents | Needs |
|---|---|---|
| `dsh-paper-panel` | library, reader, chat, notes, search, model profiles | nothing beyond DSH |
| `dsh-paper-panel-latex` | Chinese edition: translate the arXiv LaTeX source and recompile it with XeLaTeX | MiKTeX or TeX Live with `ctex`, a Song font |

## From a local checkout (development)

1. Clone this repository.
2. In DSH open **Plugins → Add plugin → Local directory** and choose the
   repository directory. That installs the core bundle.
3. To enable the Chinese edition, add the nested directory `latex/` the same way.

Both rows appear in **Plugins**; the core row is `paper-reader`, the optional one
is `paper-reader-latex`. A restart is required after installing or replacing a
bundle; the core keeps working with the extension absent.

## From npm (published builds)

```text
Plugins → Add plugin → npm package:
  dsh-paper-panel
  dsh-paper-panel-latex   (optional)
```

## From a GitHub release

Each release attaches `dsh-paper-panel-<version>.tgz` and
`dsh-paper-panel-latex-<version>.tgz`. Download, extract, and add the extracted
directory as a local plugin.

## After installing

- Point the core row's `libraryDir` at the folder that holds your PDFs, or leave
  it empty to use `<home>/Documents/DSH Papers`. The sidebar shows the folder as
  `~/…`; click it (or ⚙ → 论文库目录) to switch folders without editing YAML.
  Existing PDFs are never moved by a folder switch.
- Open **论文阅读** in the left sidebar.

## Chinese edition requirements

The extension detects, in order:

1. the arXiv id of the paper (import metadata, link, file name, or an arXiv title
   search);
2. `xelatex` (set `texPath` in the extension row if it is not on `PATH`);
3. the `ctex` package (`kpsewhich ctex.sty`);
4. the unpacked e-print with a main `.tex` file;
5. **a real compile of the untouched source.**

Only when all five pass does the reader show `翻译`. Otherwise it shows
`无法翻译：<reason>` with the full message and LaTeX log excerpts in the tooltip.
The trial compile is cached per paper, so the first selection of a paper costs
about 30–60 seconds and later ones are instant.

MiKTeX installs missing packages on demand (`--enable-installer`). TeX Live does
not, so a paper that needs packages you do not have installed is reported as
`这份源码本身无法编译：! LaTeX Error: File … not found` instead of a broken PDF.

## Troubleshooting

| Panel says | Fix |
|---|---|
| `翻译扩展未安装` | install `dsh-paper-panel-latex` |
| `本机没有找到 xelatex` | install MiKTeX or TeX Live, or set `texPath` |
| `xelatex 无法运行` | the configured path is wrong or the installation is broken |
| `本机 TeX 缺少 ctex` | install the `ctex` package (MiKTeX console or `mpm --install=ctex`) |
| `没有找到这篇论文的 arXiv 编号` | import the paper by arXiv id/link, rename the file to include the id, or keep the title close to the arXiv title |
| `arXiv 上这个条目没有 LaTeX 源码` | the authors submitted PDF only; there is nothing to recompile |
| `这份源码本身无法编译` | a package missing from your TeX installation, or a class file with a problem; the tooltip quotes the log line |
| `下载 arXiv 源码失败` | network problem; retry with the `↻` next to the reason |
