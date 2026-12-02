# Changelog

All notable changes to the paper reader are recorded here. The core plugin
(`dsh-paper-panel`, renamed from `dsh-paper-reader` in 0.4.0) and the optional
Chinese-edition bundle (`dsh-paper-panel-latex`) are versioned separately.

## dsh-paper-panel 0.4.0

- **Renamed packages.** `dsh-paper-reader` → `dsh-paper-panel` and
  `dsh-paper-reader-latex` → `dsh-paper-panel-latex`. The npm name
  `dsh-paper-reader` is already taken by an unrelated plugin, so the panel ships
  under a name of its own; the DSH sidebar entry is still **论文阅读**.
- **First-run prompt.** The first open against the default folder asks where the
  library should live — keep `<home>/Documents/DSH Papers`, point at a folder you
  already have, or decide later. The answer is remembered in
  `~/.paper-reader/config.json`; no file is moved either way.
- **Page jump.** A page box in the reader header: type a number, press Enter (or
  leave the field) and the viewer scrolls there. Out-of-range input clamps to the
  first/last page, Esc cancels the edit.
- **Chinese-edition typography in Settings.** The ⚙ dialog now edits the body
  font, an optional bold face, the synthetic emboldening amount and the leading
  ratio. Empty fields keep the LaTeX bundle's own defaults (SimSun, 2, 1.2); a
  filled value is sent with each translation and wins over the bundle row.
- **Copy and export the conversation.** Every question and answer has a copy
  button, and the chat bar exports the whole conversation as Markdown or JSON.
- **Agent chat is off the roadmap.** It cannot share the screen with the paper
  panel (a native DSH conversation only occupies the main area), so the design is
  dropped rather than half-built.

## dsh-paper-panel-latex 0.2.0

- **Per-translation typography overrides.** `startTranslation` now accepts
  `fontOptions` from the core panel (family, bold face, emboldening amount,
  leading); anything provided there wins over the bundle row's `cjkFont` /
  `cjkBold` / `cjkBoldFactor` / `cjkLinespread`. An absent value keeps the row
  config, which keeps its own defaults.
- **Renamed** from `dsh-paper-reader-latex` to `dsh-paper-panel-latex`.

## dsh-paper-reader 0.3.2

- **Larger folder headers in the sidebar.** The folder icon is 15 px, the folder
  name 13 px semibold, and the paper count 12 px.
- **Smoother PDF zoom.** Rasterizing a page (canvas + text layer) is now debounced
  for 180 ms: while the wheel is still moving the existing bitmap is restretched
  for immediate feedback and the stale text layer is hidden; the page is
  re-rendered once the gesture settles. A page bitmap is also capped at roughly
  16 megapixels, so 400% zoom no longer queues a ~4900×6400 canvas per page.

## dsh-paper-reader 0.3.1

- **`重排` next to `原文 / 中文`.** It recompiles the existing translation with
  the current typography (cached paragraphs, no model calls), so a preamble
  change does not mean translating the paper again.

## dsh-paper-reader-latex 0.1.1

- **Bold keeps the body typeface.** The Song face has no bold cut, and mapping
  bold to SimHei made `\textbf` and section titles look like another font.
  Bold is now emboldened from Song itself (`AutoFakeBold`, tunable with
  `cjkBoldFactor`), and the abstract stays upright Song instead of switching to
  KaiTi through `\itshape`.
- **Tighter CJK leading (`1.2` instead of ctex's `1.3`).** On the two-column
  CVPR paper the Chinese abstract used to fill the first column, pushing the
  introduction to page 2 behind a large empty area; the edition now keeps the
  original page count and the introduction starts on page 1.
- New row options: `cjkBold`, `cjkBoldFactor`, `cjkLinespread`.

## dsh-paper-reader 0.3.0

- **Categories in the sidebar.** Create folders (`POST /folders`, `/` makes a
  nested path), drag a paper onto a folder header or use the row's ➜ action to
  file it (`POST /move`); chats and notes move with the file, and empty folders
  stay visible. Empty folders can be deleted; a folder that still holds papers
  refuses.
- **Notes can be edited** (`POST /notes/edit`) and are collapsed by default:
  long notes clamp to a few lines with an explicit 展开全文 / 收起 toggle.
- **Highlight and selection clear themselves.** Clicking anywhere outside a note
  card dismisses the highlighted passage, and a click in the paper that collapses
  the selection empties the passage kept for the next question or note.
- **Rename and delete use in-panel dialogs.** `window.prompt` is not implemented
  in Electron, which made the rename button appear dead.
- **The library folder is no longer hardcoded.** The published patch leaves
  `libraryDir` empty (default `<home>/Documents/DSH Papers`); the sidebar shows a
  `~/…` label and the settings dialog can switch folders (`/library-dir`, stored
  in `~/.paper-reader/config.json`). A plugin-row `libraryDir` still wins.

## dsh-paper-reader 0.2.0

- **Split the Chinese edition into an optional bundle.** The core plugin no
  longer contains, imports, or requires LaTeX. `dsh-paper-reader-latex` owns the
  translation pipeline and publishes it as the `paperReaderTranslation` service;
  without it the panel says the extension is missing instead of failing.
- **Trial compile before the button.** `/capability` now compiles the untouched
  source once (cached as `compile-ok.json`) and only then offers `翻译`. A source
  that does not compile with this machine's TeX can never show the button, and
  the compiler's own message is shown instead.
- Notes are grouped by page and travel with questions as `<notes>`; the new
  `notesChars` setting caps them.
- Full-text search across the extracted text of the library (`/search`).
- Drag a PDF onto the library column to import it.
- Compiler warnings are shown as a `⚠ n` chip next to `原文 / 中文`; a failed
  compile shows its reason with a retry action.
- Chat model profiles: pick the DSH default or a saved profile from the chat bar.
- Settings writes and arXiv source fetches are serialized (a race could lose a
  settings change or unpack a package twice).
- `/chat` caps the selected passage on the Host too.
- Fixed a mojibake `locale/zh.json`.

## dsh-paper-reader 0.1.0

- First working panel: library, pdf.js reader with a text layer, chat over the
  paper text, notes, trash, settings.
- Chinese edition compiled from the arXiv LaTeX source (in the core at the time).
