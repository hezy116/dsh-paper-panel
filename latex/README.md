# dsh-paper-panel-latex

Optional Chinese edition for the [paper reader](../README.md). It translates a
paper's arXiv LaTeX source and recompiles it with XeLaTeX, so the Chinese version
keeps the authors' own two-column layout, figures, equation numbering, clickable
citations and page count.

Install it **in addition to** `dsh-paper-panel`; the core plugin routes its
translation endpoints to this bundle and explains that it is missing when it is
not installed.

## Requirements

- MiKTeX or TeX Live with `xelatex` and `ctex`.
- A Song typeface (default `SimSun`). The Chinese body is set in Song, and bold
  is emboldened from that same face, so an emphasised word keeps the body
  typeface instead of switching to a Hei face.

## What it guarantees

The `翻译` button only appears after a real trial compile of the paper's own
source succeeded with this machine's TeX installation (cached per paper). A
missing arXiv id, a missing TeX, a missing `ctex`, a PDF-only submission or a
source that does not compile are all reported in the panel with the compiler's
message instead of the button.

See [docs/DETAIL.md](docs/DETAIL.md) for the checks, the pipeline, the caches and
the limitations, and [../docs/INSTALL.md](../docs/INSTALL.md) for installation and
troubleshooting.
