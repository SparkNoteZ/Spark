# Spark changelog

Entries describe the workflow at the time of each change. Follow the [development rules](DEVELOPMENT.md) for current testing and contribution requirements.

## Unreleased

- Split `.github/workflows/ci-cd.yml` into `.github/workflows/ci.yml` (runs verification and desktop tests on pull requests and pushes to `main`) and `.github/workflows/release.yml` (runs on `v*` tags, validates the tag version, reuses the CI workflow, builds multi-platform installers, and publishes the GitHub Release). Updated `tests/unit/mac-release.test.js` and `README.md`. Verified workflow YAML parsing, workflow trigger assertions, macOS release unit tests, updater unit tests, ESLint, and Prettier.

- Keep table row and column drag handles faintly visible and highlight the corresponding handles when the pointer enters a cell. Merged cells use their shared row and column handles. Verified hover and drag behavior in English and Persian tables, all 26 block tests, the production build, TypeScript, lint, and formatting.

- Rank exact slash-menu names and aliases first so `/table 3x4` inserts a table ahead of other partial matches. Use a separate clipboard fixture so the tab-close and layout restoration scenario can run independently of table insertion. Verified all eight workspace scenarios, the empty-block hint and slash-menu test, the production build, TypeScript, lint, and formatting.

- Wait for persisted checkbox changes in the VaultHub, shared toolbar, graph, and spellcheck desktop tests. Playwright's immediate checkbox assertion could fail while the renderer was still waiting for the preferences write to complete. VaultHub restart, UI consistency, all 10 list editing scenarios, all 27 review scenarios, all four spelling scenarios, lint, and formatting passed.

- License Spark under Apache 2.0 using the standard root `LICENSE` file. Declare the license in npm and RPM metadata and ship it with the separate third-party `NOTICE`. Verified both packaged files, RPM license metadata and digests, package formatting, and both updater tests.

- Keep `NOTICE` at the project root and copy it as a readable file into packaged resources. Updated the packaging check and verified the rebuilt RPM and both updater configuration tests.

- Exclude the contents of dot-prefixed folders from the vault graph at any depth. Keep standalone dot-prefixed files eligible. The graph suite covers hidden notes, attachments and links, and all six tests, the production build, lint and formatting passed.

- Remove the retired product attribution and its standalone license from Spark. Use Spark branding in release link labels and keep third-party dependency notices in the packages. Verified TypeScript, lint, formatting, 26 focused unit tests, and the rebuilt RPM contents.

- Group third-party notices under `licenses/` and ship them as readable files beside the packaged application archive. Exclude local tooling and environment files from Git. Verified the production build, Linux RPM contents, notice and font license files, lint, formatting, and 26 focused unit tests.

- Show the typing hint only while the pointer is over an empty editable paragraph. The desktop regression test verifies that moving between adjacent empty paragraphs shows a single hint, and that moving away hides it. The build, formatting, lint, and desktop test passed.

- Show a localized typing hint in empty editable paragraphs, including the slash shortcut when enabled. The hint is drawn by the editor and does not become note content. Group test files by unit, desktop, packaging, and benchmark checks and update the commands in CI and the development guide. The production build, TypeScript, lint, all 149 unit tests, 27 editor scenarios, profile integration, and the empty paragraph hint test passed.

- Keep the original profile as the source for pending Local history migration across restarts and profile switches. Start with default preferences when the profile cannot be read, and prevent settings writes from replacing unavailable legacy preferences or corrupt preferences files. Added offline settings-write and corrupt-profile startup regression checks. The 23 focused unit tests, Electron profile integration, TypeScript, lint, formatting and production build passed.

- Add built-in optional plugin management starting with **Local history** (`local-history`), stored device-locally under `corePlugins` in `local.json` independently of external `plugins` and shared `preferences.json` (`src/core/corePlugins.js`, `src/main/localState.js`, `src/main/application.js`, `src/preload/bridge.cjs`, `src/renderer/store.ts`, `src/renderer/Settings.tsx`, `src/renderer/settings.css`, `src/editor/Editor.tsx`, `src/editor/Timeline.tsx`).
- Default **Local history** to disabled on fresh installations while migrating existing installations once from the active profile's legacy `snapshots` setting (preserving explicit `true`, explicit `false`, and unset-as-enabled behavior without overwriting recorded local choices). Defer migration without finalizing `local.json` or activating history if a configured shared profile or legacy preferences file is temporarily offline, unreadable or invalid, and persist `local.json` before mutating in-memory `corePlugins` so disk write failures never diverge runtime or UI state.
- Move the Local history toggle from **Files & links** to **Plugins → Built-in plugins**, enforce the active state across note saves and history IPC access, hide the History button and close any open timeline dialog immediately when disabled, and keep autosave, conflict detection, Undo/Redo, note renames and previously saved revisions intact.
- Added unit tests (`tests/unit/core-plugins.test.js`) and extended desktop integration tests (`tests/desktop/profile.js`, `tests/desktop/native-ui.js`, `tests/desktop/review-ui.js`) covering fresh installs, all three upgrade states, offline shared-profile deferred migration and reconnect, atomic write-failure preservation, two-account shared-profile independence across profile switches and restarts, live timeline dismissal, conflict handling, rename preservation and revision restoration. Type checking, ESLint, Prettier, all 149 unit tests across 20 suites, production build, `tests/desktop/profile.js`, `tests/desktop/native-ui.js`, `tests/desktop/review-ui.js` (27/27) and `npm run smoke` passed.

- Fix article export so an embedded note keeps its text and metadata, duplicate title blocks print once per note, and hiding an automatic title also hides its source H1 from the body and contents. Keep embedded headings out of the parent contents and preserve the original Markdown.
- Match the classic LaTeX title with regular Latin Modern Roman 17 and spaced author and date lines. Add PDF font choices for English, Persian, headings and article titles to Page & typography and export presets.
- Render Markdown callouts in PDF with selectable text, tinted backgrounds, directional accent bars and formatted content. Share callout aliases and colors across editor and export.

- Add `/title` (Article title) and `/toc` (Table of contents) blocks to the slash menu with bilingual aliases, live editor controls and identical preview/PDF layout (`src/core/articleBlocks.js`, `src/editor/blocks/slashMenu.ts`, `src/editor/blocks/commands.ts`, `src/editor/objectBlock.ts`, `src/editor/blocks/view.ts`, `src/core/render.ts`).
- Add an **Author name** preference in Settings (`src/renderer/Settings.tsx`) and per-note `modifiedAt` tracking across reads and saves (`src/main/files.js`, `src/main/application.js`, `src/renderer/store.ts`) so Article title fields resolve independently between auto, manual and hidden modes without changing the auto date across exports.
- Auto-merge the first H1 into an auto `/title` block only in export output while preserving the source note and keeping subsequent identically named H1 headings intact, move `/title` cleanly to a standalone cover page when **Title page** is enabled, and compute live H1–H3 TOC entries with reserved page-number widths, post-pagination page resolution, dot leaders and validated `xdvipdfmx` internal destinations and clickable links (`src/core/export-document.ts`, `src/core/export-pages.ts`, `src/core/export-page.css`, `src/core/print-layout.ts`, `src/main/latex.js`, `src/core/word.ts`, `src/renderer/Export.tsx`).
- Added unit and end-to-end desktop coverage (`tests/unit/blocks.test.js`, `tests/unit/priorities.test.js`, `tests/unit/store.test.js`, `tests/desktop/article-blocks.js`). Type checking, ESLint, Prettier, all 136 unit tests across 19 suites, production build, `tests/desktop/smoke.js`, `tests/desktop/article-blocks.js`, `tests/desktop/profile.js` and bundled TeX verification passed.

- Move the 2× magnifier from read-only notes to the export panel's live PDF preview. Follow pointer movement and scrolling, redraw the lens from PDF.js after a short pause and keep note zoom independent. Updated reader and export smoke tests for placement, page changes, zoom and Escape. All 12 reader scenarios, export smoke, type checking, lint, formatting and build passed. Verified the extracted Linux RPM with export smoke and a Persian preview, including toolbar layout, toggling and cleanup on close.

- Preserve list numbering, indentation, checkbox state and wrapped lines in exported documents. Keep markers with loose paragraphs and continue lists across pages. Use the first H1 for the cover, HTML title and default Report header across export themes, falling back to the file name. Match the cover style to Heading 1. Added PDF marker validation and desktop HTML, PDF and Word regression checks. All 20 focused unit tests, 10 desktop list scenarios, export smoke, type checking, lint, formatting and build passed. Verified the Linux RPM contents, Persian cover and bilingual sample, and checked all 79 ordinals across four PDF pages.

- Add [CircuitikZ](CIRCUITIKZ.md) to the slash menu with an editable RC example, cached offline previews and centered vector PDF output. Preserve display math Markdown and validate the supported paths and labels in both processes. Bundle PGF and CircuitikZ and verify them during packaging. Added parser, rejection, persistence and desktop export tests. All 132 unit tests passed. Verified insertion, editing, import, read-only mode and vector PDF on the Linux x86_64 AppImage. The packaged smoke and equation tests passed, as did the indexing benchmark on retry. Reviewed both symbol styles and a Persian node label. The broader desktop run reproduced a double-click selection failure on both the previous and new builds. Three spelling scenarios were blocked by unavailable Electron dictionaries.

- Typeset supported inline and display math as native XeLaTeX with Latin Modern Math. Validate structured math in both processes and retain the graphic fallback for unsupported notation. Added TeX dependencies, packaging coverage, rejection and layout tests and a PDF text extraction assertion. All 17 focused tests, build, type check, lint, formatting and bundled TeX verification passed. Desktop smoke passed on retry after an unexpected window close. Verified the seven-page sample had no embedded raster images.

- Center display equations, tables, table cells and standalone pictures in PDF exports. Use matching 12-point block margins and a 4-point caption gap. Keep inline graphics in their paragraphs. Added layout and desktop regression checks. All 15 focused tests, bundled TeX verification, build, desktop smoke, type check, formatting and lint passed. Reviewed the unchanged bilingual article and a separate captioned image sample.

- Size inline MathJax graphics relative to the surrounding PDF text before pagination and lower each image by its own depth below the baseline. Display equations and ordinary images retain their sizing. Added metric, TeX validation and desktop export regression checks. All 14 focused unit tests, desktop smoke, build, type check, formatting and lint passed. Reviewed the seven-page bilingual PDF from the unchanged Markdown.

- Switch English PDF text and code to Latin Modern Roman and Mono from TeX Live. Use booktabs horizontal rules with a separator below table headers. Updated offline dependencies and template and font staging tests. All nine focused tests, bundled TeX verification, build, desktop smoke, lint and formatting passed on Linux. Inspected sample pages and verified embedded fonts and sizes.

- Set PDF body text to 12 points by default and headings to 14 points, remove the extra B Nazanin scaling, add space around headings and move footers to the bottom. Keep explicit body size overrides. Updated template tests and checked actual PDF font sizes in the desktop smoke test. Focused tests, desktop smoke, build, type check, formatting and lint passed. Reviewed four-page Persian and English samples.

- Use local B Nazanin for Persian PDF text, B Titr for Persian headings and Times New Roman for English. Retain the bundled fallback for missing faces and symbols. Added font staging, heading and ezafe regression tests and normalized Arabic yeh in the PDF text extraction check. Verified embedded faces with Poppler and compiled a separate sample without installed fonts. Focused unit tests, build, desktop smoke test, lint and formatting passed.

- Fix disconnected Persian letters in PDF exports by switching both font and direction with XePersian. Preserve mixed-language punctuation, numbers, inline code and RTL table order. Added template checks in `priorities.test.js` and Persian text and number checks in the desktop export smoke test.
- Start PDF previews immediately when opening a note and keep the configured delay for edits. Share the most recent identical compilation in memory until the layout, images or vault change. Added regression tests for concurrent requests, invalidation and retries. The focused unit suite, build, desktop smoke test, TypeScript, lint and formatting checks passed. Verified bilingual output visually with bundled XeLaTeX and Poppler.

## 1.0.23

- Build and upload x64 DEB and RPM packages alongside the Linux AppImage on version tags. Both installers share the Electron build, launcher, desktop entry and icon.
- Add a package integration check that verifies metadata, extracts both archives and compares their installed payloads with the unpacked application. Local package builds, archive checks, AppImage smoke test, updater unit tests, shell syntax and workflow formatting passed. No system installation was performed.

## 1.0.22

- Wait for display equation focus before sending Escape in the desktop suite. Give the read-only and reload checks a separate note with inline and display formulas so an earlier failure cannot remove their test data.
- Verify the macOS executable at the arm64 output path. Add shell regression tests for empty signing credentials, nested bundles and rejection of universal binaries.
- Local checks passed for the renderer build, all 14 equation scenarios, 8 focused unit tests, ESLint and Prettier. The local shell tests use stand-ins for electron-builder and lipo. Actual macOS packaging requires the tagged GitHub Actions run.

## 1.0.21

### Fix empty `CSC_LINK` environment variable on unsigned macOS CI builds

- Unset `CSC_LINK` and `CSC_KEY_PASSWORD` in the ad-hoc macOS build branch of `.github/workflows/ci-cd.yml` when `secrets.CSC_LINK` is empty so `electron-builder` does not resolve an empty `CSC_LINK` string as the repository directory path.

**Verification** — Validated `.github/workflows/ci-cd.yml` YAML syntax and passed `tests/unit/updates.test.js` and `git diff --check`. macOS release packaging runs on GitHub Actions `macos-15` on tag push.

## 1.0.20

### Stabilize file-tree drag-to-folder desktop check under Xvfb

- Wait for the Files sidebar to mount and finish its `170ms` entrance animation before dragging `Dragged.md` onto `Folder` with `steps: 2` in `tests/desktop/review-ui.js` so intermediate steps do not drop onto `Folder/Subfolder` under slow Xvfb rendering, and log tree/disk diagnostics if the moved row fails to appear.

**Verification** — Prettier, ESLint, `tests/unit/updates.test.js`, and three consecutive runs of `tests/desktop/review-ui.js` (25/25 each) passed.

## 1.0.19

### Sync indexer directly after in-app file mutations

- Post direct `{ sync }` notifications from `actions.file` in `src/main/application.js` to `src/main/indexer.js` after `mkdir`, `create`, `copy`, `rename`, `move`, and `trash` operations so snapshots update immediately without relying solely on OS `inotify` watcher delivery.

**Verification** — Prettier, `npm run check` (TypeScript, ESLint, all 117 unit tests including `tests/unit/updates.test.js`), and two consecutive runs of `tests/desktop/review-ui.js` (25/25 each) passed.

## 1.0.18

### Fix Windows TinyTeX package installation in CI/CD

- Invoke `tlmgr.bat` in PowerShell (`shell: pwsh`) on `windows-latest` in `.github/workflows/ci-cd.yml` instead of `tlmgr` under Git Bash, and set `fail-fast: false` on the multi-platform release build matrix.

**Verification** — Validated `.github/workflows/ci-cd.yml` YAML syntax and passed `tests/unit/updates.test.js` and `git diff --check`. Multi-platform release builds run in GitHub Actions on tag push.

## 1.0.17

### Deterministic start-of-paragraph navigation in footnote desktop tests

- Replaced native `Home` with ProseMirror-handled `Control+Home` before same-paragraph prefix edits on inline-footnote paragraphs in `tests/desktop/review-ui.js` and `tests/desktop/editor-ui.js` so Chromium never stalls after trailing `contenteditable="false"` inline atoms.

**Verification** — Prettier, ESLint, `tests/unit/updates.test.js`, `tests/desktop/review-ui.js` (25/25), `tests/desktop/interaction.js` (6/6), `tests/desktop/list-editing.js` (10/10), `tests/desktop/live-editing.js` (8/8), and `tests/desktop/workspace.js` (8/8) passed.

## 1.0.16

### Handle concurrent non-atomic external writes during note reconciliation

- Added `readDocumentFile()` in `src/main/files.js` (used by `note()` in `src/main/application.js` and `save()` conflict checks in `src/main/files.js`) to retry briefly on transient `SyntaxError` reads caused by external non-atomic truncate-then-write updates, while still rejecting persistent corrupt JSON.
- Handled per-note read errors in `reconcile()` and added `.catch(notify)` on snapshot reconciliation in `src/renderer/store.ts` so external read failures notify cleanly instead of raising unhandled rejections.
- Staged `writeNativeNote()` in `tests/desktop/desktop-helper.js` through `.spark-<uuid>` temporary siblings and added a retry/corruption unit test in `tests/unit/native.test.js`.

**Verification** — Prettier, TypeScript, ESLint, all 117 unit tests (including `tests/unit/native.test.js` and `tests/unit/updates.test.js`), production build, and `tests/desktop/review-ui.js` (25/25) passed.

## 1.0.15

### Stabilize in-place equation drafts and widget blur caret sync

- Keep active editor/widget focus when middle-clicking a Dockview tab to close it (`src/renderer/main.tsx`), preventing an unrelated tab close from blurring and prematurely committing an active in-place `$$` draft in another note.
- Guard deferred `requestAnimationFrame` focus in in-place inline and display math widgets (`src/editor/blocks/nativeWidgets.ts`) so it never reclaims focus after the input already blurred, and preserve pending native DOM caret movements during delayed widget attribute commits (`src/editor/blocks/view.ts`).
- Extended `tests/desktop/equations.js` to wait past the 60ms blur timer after closing an unrelated tab in both multi-tab and split views.

**Verification** — Prettier, TypeScript, ESLint, all 116 unit tests (including `tests/unit/updates.test.js`), production build, and two consecutive runs of `tests/desktop/equations.js` (14/14 each) passed.

## 1.0.14

### GitHub release updates

- Point local and CI packages at [Spark releases](https://github.com/SparkNoteZ/Spark/releases). Removed the build-time repository override (`scripts/feed.js`) and updated `docs/ARCHITECTURE.md` and `README.md`. The updater supports private releases through runtime GitHub credentials without shipping a token.
- Share update eligibility between Settings and the main process for AppImage, Windows and macOS (`src/main/updates.js`, `src/main/application.js`, `src/renderer/Settings.tsx`). Keep package-managed Linux installations outside the built-in updater. Added a direct release link and tests for eligibility, version consistency and feed configuration (`tests/unit/updates.test.js`).
- Wait for Electron shutdown and retry disposable profile removal in `tests/desktop/text-layout.js`, `tests/desktop/native-ui.js`, `tests/desktop/vault-hub-ui.js` and `tests/desktop/desktop-helper.js` to avoid `ENOTEMPTY` cleanup races in CI, and set `TEXLIVE_PREFER_OWN=1` for `tlmgr` in `.github/workflows/ci-cd.yml`.

**Verification** — TypeScript, ESLint, Prettier, all 116 unit tests (including `tests/unit/updates.test.js`), production build, `tests/desktop/smoke.js`, `tests/desktop/profile.js`, `tests/desktop/ui-consistency.js`, `tests/desktop/text-layout.js`, `tests/desktop/native-ui.js`, `tests/desktop/vault-hub-ui.js`, and unpacked Linux build `app-update.yml` verification passed. Windows and macOS release installers run in GitHub Actions on tag push.

### Compact editor layout and table handles

- Kept shared formatting tools on a single scrollable row with directional controls when space runs out. Compact tabs follow the width of each dock group. Short windows use a denser activity rail, and the export inspector leaves more room for editing. Added minimum-size and 940px workspace checks with the export panel open in `tests/desktop/ui-consistency.js`.
- Hid whole-table, row and column grips at rest. Hovering a grip, focusing it with the keyboard or dragging reveals the control without moving the table. Adjusted `tests/desktop/reorder-ui.js` and `tests/desktop/ui-consistency.js` for hover, pointer exit and dragging in both text directions.

**Verification** — Build, TypeScript, targeted ESLint and Prettier, 31 block and visual unit tests, and both desktop suites (UI consistency and reorder) passed. Inspected 940×520 and 820×520 layouts with Files and Export open together.

### Priority fixes for reading, editing, history and export

- **Database** — Centered the delete glyph, added accessible field names, sort states, empty results and automatic direction. Filtering uses displayed columns and query folder boundaries. Blank numbers and unselected options stay empty. Duplicate or reserved column names cannot overwrite values. Extended `ui-consistency.js` with deletion after sorting and filtering, undo and duplicate-name coverage.
- **Typography and startup** — Bundled Vazirmatn and Liberation Mono, fixed base typography independently of old font preferences and retained zoom. Kept the floating toolbar inside the editor pane so it cannot cover file navigation. Centered and compacted VaultHub, limited list height and adjusted narrow layouts. Updated `vault-hub-ui.js`, `ui-consistency.js` and the marquee preview wait in `workspace.js`.
- **Editor and Reading** — Ctrl+wheel scales the note from 50% to 300% without changing app chrome. Click the percentage to reset. Reading adds a separate 2× lens with Escape dismissal. Extended `reader.js` for both modes and unchanged source bytes.
- **Code** — Shared Shiki tokenization for live and read-only decorations, HTML and PDF with light and dark colors. Unknown languages stay plain. Added token offset and typing checks in `priorities.test.js` and `code-entry.js`.
- **Local history** — Save comparisons store the completed native version alongside the pre-save archive in the local profile. This uses additional disk space. The history dialog shows localized times and line counts, compares against the previous or current text and offers explicit restoration. Legacy archives keep their original files and compare with current text. Added label, diff and restore coverage in `priorities.test.js`, `native.test.js` and `review-ui.js`.
- **PDF** — Replaced Chromium PDF printing with local XeLaTeX, XePersian and xdvipdfmx. A fixed template typesets text, syntax tokens and centered tables from structured pages. Equations and graphics use rendered PNGs. The build stages a per-platform TinyTeX tree and tests the engine with shell escape disabled. Added TeX escaping, table, HTML token and PDF producer assertions in `priorities.test.js` and `smoke.js`.

**Verification** — TypeScript, lint, formatting, 114 unit tests, production build, TeX staging and the 10,000-note benchmark passed. All 17 desktop suites passed across the Linux runs after focused reruns. The unpacked Linux x64 build passed smoke, reader, review, workspace, live editing, code entry, UI consistency and VaultHub tests. Earlier runs exposed a TeX table compatibility issue, a floating toolbar covering file navigation, and timing sensitivity during drag selection and annotation. Windows x64 and macOS arm64 packages and CI were not run locally.

### Block & list indentation (Tab / Shift+Tab, Ctrl+] / Ctrl+[, toolbars, and nested task lists)

- **Native block `indent` schema, persistence, and export (`src/core/blockSchema.js`, `src/core/markdown.js`, `src/core/blockSession.js`, `src/core/richText.js`, `src/core/render.ts`):** Added an optional `indent` attribute (`1..8`) to block nodes with Markdown `::: {indent=N}` round-trip parsing/projection and `margin-inline-start` rendering for both LTR and RTL Persian documents and exports.
- **Unified indentation commands, keyboard shortcuts, and nested list styling (`src/editor/blocks/commands.ts`, `src/editor/blocks/view.ts`, `src/editor/blocks/page.css`):** Implemented `createIndentTransaction()`, `indentCommand`, `outdentCommand`, `indentSelection()`, `outdentSelection()`, `backspaceOutdent()`, and `enterIndentedBlock()`. `Tab` / `Shift+Tab` (plus `Mod-]` / `Mod-[` with Persian physical `BracketRight` / `BracketLeft` fallback) now indent and outdent paragraphs, headings, blockquotes, multi-block / `Ctrl+A` selections (protecting locked YAML frontmatter), continuation paragraphs inside list items, multi-line code selections, and lists (nesting non-first items via `sinkListItem` / un-nesting via `liftListItem`, indenting outermost list blocks on first-item / whole-list `Tab`, and never letting `Tab` / `Shift+Tab` steal focus out of the editor). Fixed nested task-list CSS in `src/editor/blocks/page.css` so `Tab`-indented sub-tasks visibly indent under their parent checkbox instead of cancelling list padding, and added hierarchical nested bullet/ordered markers.
- **Toolbar, floating selection bar, and context menu controls (`src/editor/blocks/Toolbar.tsx`, `src/editor/blocks/interactions.ts`, `src/renderer/i18n.ts`, `src/renderer/workspace.css`):** Added localized `Increase indent` / `Decrease indent` (`افزایش تورفتگی` / `کاهش تورفتگی`) buttons to the top `SharedToolbar` (compact `27px` icon layout keeping a single row), the floating `.selection-toolbar`, and the editor right-click `Format` submenu.
- **Tests and verification:** Added unit tests in `tests/unit/blocks.test.js` (paragraph/heading/list indentation, `Enter` carry/outdent, `Backspace` outdent, first-item vs nested list indent/outdent, locked YAML protection, and `::: {indent=N}` Markdown round-trip) and desktop regressions in `tests/desktop/list-editing.js` (LTR/RTL paragraph indent, focus retention, floating toolbar indent, first-item list indent, nested task checkbox visual offset, and reopen persistence). Verified with Prettier, `git diff --check`, `npm run check` (TypeScript, ESLint, 111/111 unit tests across 15 files), `npm run build`, `node tests/desktop/list-editing.js` (10/10), `node tests/desktop/code-entry.js` (8/8), `node tests/desktop/ui-consistency.js`, `node tests/desktop/interaction.js` (6/6), and `node tests/desktop/editor-ui.js` (27/27).

### Eliminate phantom lines around image captions

- **Fix block-in-inline split on image tokens (`src/editor/blocks/page.css`, `src/editor/blocks/view.ts`):** Removed `.media-frame` from the block-level `section > div` exception in `.spark-token` and styled `.spark-token:has(.media-frame)` as `display: inline-block` (`max-width: 100%; vertical-align: middle`) so inline image atoms no longer split their enclosing `<p>` into anonymous block boxes that rendered phantom empty lines above the image and below its caption (where pressing `Backspace` deleted the entire image). Moved standalone standard Markdown image alignment (`image.attrs.align`) to enclosing paragraph decorations (`standaloneImageAlign()`) in `src/editor/blocks/view.ts` (for both top-level and nested paragraphs) and cleared conflicting paragraph-level alignment when an image's own alignment control is used.
- **Tests and verification:** Added an Electron desktop regression in `tests/desktop/editor-ui.js` checking zero extra vertical space above images and below captions, single-step `ArrowDown` navigation across image blocks, clean pasted-image metrics, and safe `Enter` + `Backspace` from a following paragraph without deleting the image. Verified with `npx tsc --noEmit`, `npx eslint` and `npx prettier --check` on edited files, `npm run build`, `npm test -- tests/unit/blocks.test.js` (24/24), `node tests/desktop/editor-ui.js` (27/27), `node tests/desktop/workspace.js` (8/8), and `node tests/desktop/live-editing.js` (8/8).

### Inline file/folder creation, list Backspace fix, and Notion-style floating selection toolbar

- **Fix two-step list `Backspace` toggle loop (`src/editor/blocks/commands.ts`, `src/editor/blocks/view.ts`):** Added `backspaceAfterList` ahead of ProseMirror's `baseKeymap` so pressing `Backspace` a second time on an empty trailing paragraph right after a bullet, numbered, or task list deletes the empty paragraph and returns the caret to the end of the previous list item (instead of `deleteBarrier` re-wrapping it back into a new `list_item` and toggling endlessly between `List` and `Normal text`). Also merges non-empty paragraphs after a list cleanly, rejoins adjacent same-type lists when an intermediate empty paragraph is deleted, and protects trailing `code_block` list items.
- **Single- and multi-block list/block conversion (`src/editor/blocks/commands.ts`):** Added shared `activeListKind()`, `activeBlockLabel()`, `createToggleListTransaction()`, `toggleListSelection()`, `turnSelectionInto()`, and `applyBlockStyle()` with full `AllSelection` (`Ctrl+A`) support, preserving inline marks, links, math, and locked YAML frontmatter across single- and multi-paragraph selections.
- **Notion-style floating selection toolbar and default-hidden top toolbar (`src/editor/blocks/interactions.ts`, `src/editor/blocks/Toolbar.tsx`, `src/editor/blocks/page.css`, `src/renderer/Settings.tsx`, `src/renderer/i18n.ts`):** Upgraded `.selection-toolbar` with compact SVG icons, a `Turn into` block switcher, direct `List` / `Numbered list` / `Task` toggles, inline formatting marks, a non-blurring Text/Highlight color swatch popover, `Link`, `Inline formula`, and `Alignment & direction` controls, plus a `Turn into` submenu in the editor context menu. Hid the top `SharedToolbar` by default (`preferences.toolbar === true` re-enables it in `Settings → Appearance`) and enriched it with direct `List` / `Numbered list` / `Task` buttons and expanded block-type choices.
- **Folder-aware inline file/folder creation and removal of `Ctrl+N` (`src/renderer/FilesPanel.tsx`, `src/renderer/store.ts`, `src/renderer/main.tsx`, `src/renderer/Settings.tsx`, `src/renderer/workspace.css`):** Replaced modal full-path file/folder creation prompts with inline `.file-create-row` / `.file-create-input` rows inside the `Files` tree (matching inline rename). Clicking a folder targets it (`data-target-folder="true"`) for header `New note` / `New folder` creation, clicking empty tree space resets the target to vault root, and right-clicking a folder (`New note inside` / `New folder inside`) or using `+` / Command Palette opens inline creation in `Files`. Removed the `Ctrl+N` shortcut completely.
- **Tests and verification:** Added unit regressions in `tests/unit/blocks.test.js` (2-step list Backspace across bullet/ordered/task lists, non-empty join, split-list rejoin, multi-paragraph list conversion, and locked YAML protection), added desktop regressions in `tests/desktop/list-editing.js`, `tests/desktop/review-ui.js`, and `tests/desktop/ui-consistency.js`, and aligned `tests/desktop/smoke.js`, `tests/desktop/vault-hub-ui.js`, `tests/desktop/editor-ui.js`, `tests/desktop/equations.js`, `tests/desktop/interaction.js`, `tests/desktop/live-editing.js`, `tests/desktop/workspace.js`, and `tests/desktop/code-entry.js`. Verified with Prettier, `git diff --check`, `npm run check` (TypeScript, ESLint, 110/110 unit tests across 15 files), `npm run build`, and 11 desktop suites (`list-editing` 9/9, `review-ui` 25/25, `ui-consistency`, `smoke`, `vault-hub-ui`, `editor-ui` 26/26, `interaction` 6/6, `live-editing` 8/8, `workspace` 8/8, `equations` 14/14, `code-entry` 8/8).

### Native multi-block marquee selection (translucent selection rectangle)

- **Marquee drag selection in Live mode (`src/editor/blocks/marquee.ts`):** Restored multi-block selection by dragging a translucent blue rectangle (`.block-marquee`) from the empty page margins, bottom padding, or vertical gaps between blocks in the native ProseMirror editor, matching the original visual styling (`.block-marquee`, `.block-preview`, `.block-selected`) in `src/editor/blocks/page.css`. Supports live ProseMirror decoration previews, edge auto-scrolling in long notes, `Escape` cancellation during drag or after selection, multi-block `Copy`/`Cut` (`text/plain` and `text/html`), single-step `Backspace`/`Delete` and typing/paste replacement with full `Undo` block-ID restoration, group `Alt+ArrowUp`/`Alt+ArrowDown` reordering, locked YAML frontmatter protection, hiding the floating text bubble in `src/editor/blocks/interactions.ts` during marquee selection, and seamless coexistence with normal text drag selection, block handles, Read-only mode, and single-click `GapCursor` placement.
- **Tests and verification:** Added unit tests in `tests/unit/blocks.test.js` and Electron desktop regression tests in `tests/desktop/workspace.js` (multi-block selection across English, display formula and Persian blocks, `Escape` cancel, copy, delete + `Undo` block IDs, and long-note edge auto-scroll). Verified with Prettier, `git diff --check`, `npm run check` (108/108 unit tests across 15 files, TypeScript, ESLint), `npm run build`, `node tests/desktop/workspace.js` (8/8), `node tests/desktop/equations.js` (14/14), `node tests/desktop/editor-ui.js` (26/26), and local `npm run package:rpm` with `rpm -K` digest check.

### Block navigation, virtual GapCursor, and trailing non-text block exit

- **Native `GapCursor` and block navigation (`src/editor/blocks/blockNavigation.ts`):** Added a custom RTL/LTR-aware ProseMirror `GapCursor` selection and `blockNavigationPlugin` that lets users reach, type (including Persian/IME and `beforeinput`), press `Enter`, or invoke `/` after, between, or before display formulas (`component` and imported `special` `$$...$$`) and all other closed or isolated blocks (`code_block`, `table`, `columns`, `panel`, `blockquote`, lists, `horizontal_rule`, `Diagram`, `HTML`, `Database`, footnotes, and plugin `object` blocks) without injecting spurious trailing paragraphs or dirtying untouched documents. Protected locked YAML frontmatter at index 0 from leading gap cursors, leading insertions, and `Backspace` selection.
- **Unified keyboard and pointer exit across editor and widgets:** Updated `src/editor/blocks/view.ts`, `src/editor/blocks/nativeWidgets.ts`, `src/editor/Editor.tsx`, `src/editor/blocks/composer.ts`, `src/editor/blocks/commands.ts`, `src/editor/blocks/interactions.ts`, and `src/editor/blocks/page.css` so explicit `Enter`/`Apply` commits on in-place and floating display equations (as well as footnotes and link reference definitions) place the cursor cleanly after the block while silent blur/flush commits preserve existing selection and bytes; upgraded `Mod-Enter` (`Ctrl+Enter` / `Cmd+Enter`) to exit any enclosing block, `Enter`/`Shift-Enter` on `NodeSelection` to insert below/above predictably, `Ctrl+End` to land on a trailing `GapCursor` instead of destructive `NodeSelection`, `insertNode()` to handle `GapCursor` positions and `horizontal_rule`, `.link-bar` to wrap links inserted at a gap, and pointer clicks below the last closed block (or between closed blocks) to focus a visible zero-layout-shift `.spark-gapcursor` in Live mode only.
- **Tests and verification:** Added unit tests in `tests/unit/blocks.test.js` and Electron desktop regression tests in `tests/desktop/equations.js` and `tests/desktop/editor-ui.js`. Verified with Prettier, `git diff --check`, `npm run check` (TypeScript, ESLint, and full unit suite), `npm run build`, `node tests/desktop/equations.js` (14/14), `node tests/desktop/editor-ui.js` (26/26), `node tests/desktop/code-entry.js` (8/8), and `npm run smoke`.

### Spark branding, new brand icons, and tag-driven multi-platform CI/CD

- **Consolidate naming from Spark Blocks to Spark:** Merged `antigravity/ui-redesign` into `main`, removed the preview-only `scripts/blocks-rpm.sh` script and `package:blocks` npm script, updated `packaging/spark-notes.spec`, `docs/EDITOR.md`, and `README.md` to use the plain `Spark` identity, and configured `BrowserWindow` in `src/main/application.js` to load `resources/icon.png` (bundled via `package.json` `build.files`).
- **New Spark application logo and platform icon assets:** Redesigned `resources/icon.svg` with a faceted 4-point crystal Spark prism and warm-gold companion ember over a deep indigo-violet squircle tile, and generated matching `resources/icon.png` (512×512), multi-size `resources/icon.ico` (16–256px), and Retina-complete `resources/icon.icns` (16–1024px) assets.
- **Multi-platform packaging and tag-triggered GitHub Actions CI/CD:** Added Linux (x64 AppImage), Windows (x64 NSIS), and macOS Apple Silicon (`arm64`-only DMG + ZIP) packaging targets and space-free artifact names in `package.json`, and replaced `.github/workflows/linux.yml` with `.github/workflows/ci-cd.yml`. Pull requests, pushes to `main`, and `v*` tags run type checks, lint, unit tests, the 10,000-note indexing benchmark, production build, and desktop integration suites; pushing a matching `v<version>` tag additionally builds all three platforms after tests pass, verifies the Linux AppImage via smoke test and macOS `arm64`-only architecture via `lipo`, and publishes a GitHub Release.
- **Verification:** Validated `.github/workflows/ci-cd.yml` YAML and `package.json` build config, verified generated PNG/ICO/ICNS icon binaries, and passed Prettier (`src/main/application.js`), `npm run check` (TypeScript, ESLint, 105/105 unit tests across 15 files), `npm run build`, `git diff --check`, `npx electron-builder --linux dir --x64 --publish never` (confirming `resources/icon.png` in `app.asar`), and `npm run smoke`. Windows NSIS (`win-x64`) and macOS Apple Silicon (`mac-arm64`) installer builds cannot run locally on Linux and execute on GitHub Actions `windows-latest` and `macos-15` runners on `v*` tags.

### Direct-in-destination vault import, post-import report, and Vault Entry Page (VaultHub)

- **Convert Markdown vaults directly into the selected destination folder:** Refactored `migrateFolder()` in `src/main/native.js` to write converted `.md.spark` notes and copied attachments directly into the chosen destination directory instead of creating a nested `*-Spark-*` subfolder via `fs.mkdtemp()`. Enforced empty-destination, non-overlapping path, and symlink validation before writing, with safe rollback that removes only newly created entries while preserving a pre-existing empty folder.
- **Post-import conversion report (`ImportReport`):** Extended `migrateFolder()` (`src/main/native.js`) and `migrateVault()` (`src/main/application.js`) to collect structured conversion reports covering converted notes, copied files, folder counts, missing/ambiguous link warnings, migrated metadata (history, bookmarks, layout, local workspace data), and all detected file errors. Added `src/renderer/ImportReport.tsx` to display the full filterable report after import (on success, warning, or failure) with direct actions to open the converted Spark vault, reveal it in the file manager, retry, or return to the vault list.
- **Vault Entry Page (`VaultHub`) and vault management service:** Added `src/main/vaults.js` and validated IPC endpoints in `src/main/application.js` and `src/preload/bridge.cjs` (`listVaults`, `closeVault`, `pickParent`, `createVault`, `renameVault`, `deleteVault`, `revealVault`) plus store actions in `src/renderer/store.ts` (`leaveVault`, `refreshVaults`, `createVault`, `renameVault`, `deleteVault`). Built `src/renderer/VaultHub.tsx` with vault listing (format badge, note count, path, last-opened date, missing-folder detection, search filter), new-vault creation modal, existing folder opener, direct Markdown vault import, in-place folder rename on disk with history/layout/UUID preservation, reveal in folder, safe removal (`Remove from list` and confirmation-gated `Move to trash`), quick language/theme controls, an `All vaults` button and menu entry in the workspace app bar (`src/renderer/main.tsx`), Persian translations (`src/renderer/i18n.ts`), and a `Show vault manager on startup` preference (`src/renderer/Settings.tsx`).
- **Tests and verification:** Updated `tests/unit/native.test.js` and `tests/desktop/native-ui.js` for direct-in-destination conversion and `ImportReport`, extended `tests/unit/store.test.js` for `leaveVault()`, and added `tests/unit/vaults.test.js` and `tests/desktop/vault-hub-ui.js`. Verified with `npm test -- tests/unit/native.test.js tests/unit/vaults.test.js tests/unit/store.test.js`, `npm run check` (TypeScript, ESLint, 105 unit tests across 15 files), `npm run build`, Prettier, `git diff --check`, and desktop integration suites `tests/desktop/native-ui.js`, `tests/desktop/profile.js`, and `tests/desktop/vault-hub-ui.js`.

### Preserve concurrent equation drafts

- Keep a floating composer's selection through attribute changes to a different leaf widget in the same editor. In `src/editor/blocks/composer.ts` and `view.ts`, verify both document revisions and the widget size before reusing the selection. Reject stale submissions and keep the draft available for recovery when shutdown or a vault switch cannot safely commit it.
- Added Electron regressions in `tests/desktop/equations.js` for paired display and inline drafts on tab close, vault switch, window close and relaunch, including exact placement, neighboring IDs and separate split editors. Added a failed-flush and retry test in `tests/unit/store.test.js`.
- Report blocked shutdown through the renderer notification in `src/renderer/store.ts`. All 16 desktop suites passed during this change. After the notification fix, reran `npm run check` (102 unit tests), all 13 equation scenarios including the stale-target warning, the production RPM build, digest verification and the unpacked RPM smoke test. The 10,000-note benchmark, Prettier and `git diff --check` passed.

### Codex review round 2: synchronous new-formula commits, scoped tab-close flush, and widget flusher lifecycle cleanup

- **Synchronous commit for new formula and block insertion (P0):** Wire idempotent synchronous `onCommit` callbacks into `composeBlock()` across `src/editor/blocks/commands.ts` (`Ctrl+M`, `Ctrl+Shift+M`, toolbar buttons, slash `/latex`, and custom block insertion) and `src/editor/blocks/view.ts` (generic editable widget composer) so uncommitted new formula drafts flush synchronously before save-locking on window close, tab close, and vault switching while preventing duplicate insertions on normal `Enter`/`Tab`/button submission and preserving explicit `Escape` cancellation. Guard `pointerdown` dismissal in `src/editor/blocks/composer.ts` against `.vault-trigger` and vault menu popovers so switching vaults flushes rather than discards active composer drafts. Added end-to-end Electron regression tests in `tests/desktop/equations.js` (including the exact `Ctrl+M` -> `"formulaTest"` -> window close -> reopen flow).
- **Scope individual tab-close flushing to the closing editor (P1):** Pass the closing editor's DOM scope from `dock.onDidRemovePanel` in `src/renderer/main.tsx` into `releaseClosedNote()` in `src/renderer/store.ts` and remove the unscoped `finishWidgetEdit()` call inside `releaseClosedNote()`, so closing an unrelated tab never commits or dismisses another open note's active draft while global flushing remains intact for window close and vault switching. Added unit coverage in `tests/unit/store.test.js` and multi-tab + split-view Electron regression coverage in `tests/desktop/equations.js`.
- **Clean up widget flusher registrations on widget destruction and teardown (P2):** Return/register flusher disposers across every widget in `src/editor/blocks/nativeWidgets.ts` (YAML, inline/display math, footnotes, Mermaid, HTML, embeds, link definitions), invoke all disposers in `widget()` NodeView `destroy()` (`src/editor/blocks/view.ts`), unregister composer flushers inside `close()` (`src/editor/blocks/composer.ts`), and add `activeWidgetFlusherCount()` plus `clearWidgetFlushers(scope?)` in `src/renderer/store.ts` (invoked during editor unmount in `src/editor/Editor.tsx`). Added lifecycle leak regression tests in `tests/unit/widget-lifecycle.test.js`, `tests/unit/store.test.js`, and `tests/desktop/ui-consistency.js`.
- **Deterministic persistence synchronization in mixed-atom regression test (P2):** Replace the no-op `waitForCondition(async () => true, ...)` in `tests/desktop/equations.js` (`MixedAtoms.md`) with in-memory DOM assertions, `Ctrl+S`, tab close/reopen synchronization, and disk byte/block-ID verification.
- Passed complete Round 2 verification: `npm run check` (TypeScript, ESLint, 101/101 unit tests across 14 files), Prettier on all changed files, `git diff --check`, `npm run build`, 10,000-note benchmark (`7.646s` index / `1.312ms` search), all 16 desktop suites (including `tests/desktop/equations.js` 10/10), second fresh-profile pass of all 7 migrated suites (51/51 scenarios), `npm run package:blocks`, `rpm -K` (`digests OK`), and packaged `SPARK_BINARY` smoke test against the extracted `/opt/spark-notes-blocks/spark-notes-blocks` binary.

### Codex review stabilization fixes: mixed-atom math safety, synchronous widget draft flush, incremental spellcheck, and restored test assertions

- **Prevent data loss during selection-to-formula conversion (P0):** Add `selectionHasInlineAtom()` and `plainFormulaSelection()` in `src/editor/blocks/commands.ts` and wire them into `src/editor/blocks/view.ts` (`$` shortcut), `src/editor/blocks/interactions.ts` (floating `.selection-toolbar` math button), and `src/editor/blocks/commands.ts` (`Inline formula` / `Formula` insertion) so selections containing inline atoms (inline formulas, images, footnotes, hard breaks, embeds) or inline code are never destructively stripped via `textBetween`. Added unit coverage in `tests/unit/blocks.test.js` and desktop regression tests in `tests/desktop/equations.js` verifying untouched disk content and block IDs across all five inline-atom types.
- **Synchronous draft flush for active native widget editors (P0):** Add `registerWidgetFlusher()` and scoped `finishWidgetEdit(scope?)` in `src/renderer/store.ts`, invoke scoped flush synchronously in Dockview's `onDidRemovePanel` (`src/renderer/main.tsx`), `ModeSwitch.changeMode` and unmount cleanup (`src/editor/Editor.tsx`), and global flush before save-locking in `closeWorkspace`, `switchVault`, `flushAll`, and `releaseClosedNote`. Audited and wired synchronous flush plus explicit `Escape` draft cancellation across all nine native widgets (`src/editor/blocks/nativeWidgets.ts`: display equations, inline equations, YAML properties, callout titles, HTML cards, Mermaid diagrams, embed target pickers, footnotes, link reference definitions), floating math/block composers (`src/editor/blocks/composer.ts` with synchronous `onCommit` callback), and `.link-bar` (`src/editor/blocks/interactions.ts`). Added unit tests in `tests/unit/store.test.js` and desktop regression coverage in `tests/desktop/equations.js` (immediate tab close, vault switch, window close, reopen, and Escape cancel) and `tests/desktop/ui-consistency.js` (Escape cancel and immediate tab-close flush across all eight remaining widgets).
- **Incremental spellchecking and bounded LRU cache (P1):** Replace full-DOM rescans and whole-cache clearing (`checked.clear()` at 4,096 entries) in `src/editor/blocks/spelling.ts` with `BoundedWordCache` (8,192-entry LRU eviction), `MutationObserver`-driven incremental text-node/subtree scanning and removal pruning, and visibility-change-only `ResizeObserver` triggers. Reduced average keystroke + spellcheck frame latency on a 4,600-distinct-word (155-paragraph) document from `124.3 ms` (`p95 151.3 ms`, `max 207.9 ms`) to `41.1 ms` (`p95 51.1 ms`, `max 53.8 ms`, ~3.0x end-to-end / >11x JS work reduction above the ~33.3 ms 2-rAF vsync floor). Added unit tests in `tests/unit/spelling.test.js`.
- **Restore migrated test assertions (P2):** Restore single-block RTL Persian copy, cross-block mixed RTL/LTR drag copy (`پاراگراف سوم\n\nMoving this one`), `Long.md` cross-block copy without disk writes, and post-reload split-view verification (both `.dv-groupview` panes, side-by-side geometry, active `Notes.md` and `Journal.md` tabs, rendered content, and disk bytes) in `tests/desktop/workspace.js`; restore visible selection highlight rect checks in light/dark themes and heading trailing-space width plus leading-space Undo in `tests/desktop/live-editing.js`; restore Toolbar inline `Code` mark toggle coverage in `tests/desktop/code-entry.js`.
- Passed final verification after Codex-review fixes: `npm run check` (TypeScript, ESLint, 98/98 unit tests across 13 files), Prettier on all changed files, `git diff --check`, `npm run build`, 10,000-note indexing benchmark (`7.904s` index / `1.413ms` search), all 16 desktop integration suites (plus fresh-profile repeat runs of all 7 migrated suites including 3 consecutive passes of `tests/desktop/workspace.js`), `npm run package:blocks`, `rpm -K` (`digests OK`), and packaged `SPARK_BINARY` smoke test against the extracted `/opt/spark-notes-blocks/spark-notes-blocks` binary.

### Native editor stabilization, spellcheck, and full desktop test migration

- Add native ProseMirror spellcheck support in `src/editor/blocks/spelling.ts`, `src/editor/blocks/view.ts`, `src/editor/blocks/interactions.ts`, and `src/editor/Editor.tsx`: scan visible editable prose using Electron's English and Persian dictionaries (`spark-spelling` CSS highlights), exclude code blocks, inline code, math and widgets, clear highlights in Read-only or inactive tabs, and expose right-click replacement suggestions that preserve inline marks and undo history.
- Fix genuine native editor regressions uncovered during test migration:
  - Guard `codeLabel()` in `src/editor/codeLanguages.js` and `src/editor/blocks/Toolbar.tsx` against `null` languages on untyped code blocks (previously caused a React crash when focusing a plain-text code block).
  - Separate typing, deletion (`Backspace`/`Delete`) and structural/formatting edits into distinct `prosemirror-history` undo groups in `src/editor/blocks/view.ts`, and add physical `event.code` fallbacks (`KeyZ`, `KeyY`, `KeyB`, `KeyI`, `KeyU`) for non-Latin (Persian) keyboard layouts.
  - Keep `.toolbar .heading-menu` enabled on `AllSelection` (`Ctrl+A`) in `src/editor/blocks/Toolbar.tsx`.
  - Restore editor focus after toggling task checkboxes in `src/editor/blocks/view.ts` so `Ctrl+Z` immediately undoes checkbox edits.
  - Preserve inline objects (`inline_component`, `token`, `image`) in clipboard plain text via `clipboardTextSerializer`, guard inline `code` marks against math/auto-pair triggers, support `Tab`/`Shift+Tab` indentation in code blocks, empty-pair `Backspace`, backtick selection wrap, empty list-item `Backspace` lifting, typed ` ``` `/`~~~` fence language picker, and Escape cancellation on freshly created empty `$$` display equations (`src/editor/blocks/view.ts`, `src/editor/blocks/nativeWidgets.ts`).
  - Support slash menu arguments (`/code <lang>`, `/table RxC`, `/callout <kind> [title]`), preserve HTML table cell `align` attributes on paste (`src/core/blockSchema.js`), support TSV/Markdown table paste and rich context-menu HTML table paste (`src/editor/blocks/interactions.ts`), and append clipboard images into the top-left cell of a `CellSelection` (`src/editor/blocks/commands.ts`).
  - Extend `finishWidgetEdit()` in `src/renderer/store.ts` to commit active in-place native widget inputs (YAML, footnotes, callout titles, HTML/embed/link-def cards) before closing or switching vaults.
- Migrate all seven remaining legacy desktop test suites (`tests/desktop/code-entry.js`, `tests/desktop/equations.js`, `tests/desktop/interaction.js`, `tests/desktop/list-editing.js`, `tests/desktop/live-editing.js`, `tests/desktop/spelling-ui.js`, `tests/desktop/workspace.js`) to native Spark v3 (`.md.spark`) and ProseMirror using `tests/desktop/desktop-helper.js`, and update `docs/DEVELOPMENT.md`.
- Add data-integrity regression unit tests in `tests/unit/store.test.js` (switching documents during an active native save), `tests/unit/native.test.js` (atomic rename fault injection and recovery on retry), `tests/unit/blocks.test.js` (comprehensive CRLF preservation of complex YAML, embeds, attachments, nested lists, folded callouts, multiline HTML, footnotes, unclosed fences, unknown plugin objects, and widget attribute Undo/Redo), and `tests/unit/code-languages.test.js` (`null`/`undefined` language guard).
- Passed `npm run check` (TypeScript, ESLint, 94/94 unit tests), Prettier on all changed files, `git diff --check`, production build, 10,000-note indexing benchmark (`7.728s` index / `1.613ms` search), all 16 desktop integration suites (plus two consecutive fresh-profile runs of all 7 migrated suites with 47/47 scenarios passing each run), `npm run package:blocks`, `rpm -K`, and packaged `SPARK_BINARY` smoke test.

### Markdown and YAML preservation during native edits

- Use the Markdown parser's HTML value in `src/core/blockSession.js` so editing a sibling paragraph quotes multiline HTML exactly once. Keep appended definitions out of unclosed callout fences while resolving references before the fence.
- Recover fold markers in legacy v3 panels when the original header confirms the marker. Preserve literal title punctuation and untouched records. Added HTML, fence and panel regression cases in `tests/unit/blocks.test.js`.
- Preserve YAML key types in `src/editor/blocks/nativeWidgets.ts`. Extended `tests/desktop/ui-consistency.js` to check saved numeric keys both alone and alongside a string key with the same spelling.
- Passed 44 tests across the blocks, native and core suites, the production build, the UI consistency desktop suite with a disposable profile, TypeScript, ESLint, Prettier and `git diff --check`.

### Native in-place callouts, quotes, HTML, embeds, and link definitions

- Upgrade pre-redesign v3 `special` callouts (including directive-wrapped callouts), `component` callouts, and empty quotes/lists in memory inside `src/core/blockSession.js` so existing `.md.spark` notes open as native editable ProseMirror `panel`, `blockquote`, and list nodes without altering untouched files on disk.
- Expand the native callout catalog (`quote`, `info`, `abstract`, `todo`, `example`, `caution`, `question`, `bug`) and add foldable `+`/`-` callout preservation and toggle controls in `src/core/blockSchema.js`, `src/core/blockSession.js`, `src/core/richText.js`, `src/editor/blocks/nativeWidgets.ts`, and `src/editor/blocks/Toolbar.tsx`.
- Keep empty blockquotes, blockquotes containing block HTML, and list items starting with quotes/code/headings native instead of falling back to `special`, and round-trip exported `<u>` and `<span style="color|background-color">` tags back into ProseMirror `underline` and `paint` marks.
- Replace remaining floating `composeBlock` popups with native in-place controls in `src/editor/blocks/nativeWidgets.ts`, `src/editor/blocks/view.ts`, `src/editor/blocks/commands.ts`, `src/editor/blocks/interactions.ts`, and `src/editor/blocks/Toolbar.tsx`: Preview/Split/Code cards for HTML blocks, inline target picker and preview cards for note/PDF embeds, inline rows for Markdown link reference definitions, empty YAML frontmatter (`---\n---`) handling, unified `.link-bar` insertion with note suggestions, and blocking accidental raw-JSON popups on double-clicking Database/Query/object blocks or footnote reference tokens.
- Harmonize typography, colors, and sizing across native block widgets (`src/editor/blocks/page.css`, `src/renderer/style.css`): override muted `aside` text color on `.native-panel` so callout body text uses `var(--ink)`, scale callout titles with the note font, add light/dark `--panel-ink` contrast, align `blockquote` and `.callout-panel.quote` with the active theme accent, unify card headers/surfaces across code, YAML, diagram, HTML, embed, and database blocks with `Vazirmatn` Persian UI font support, remove double-boxing inside `.embed-card`, and compact `.link-bar` primary buttons.
- Added legacy callout upgrade, quote/list edge-case, and inline mark round-trip tests in `tests/unit/blocks.test.js`, plus callout text color, foldable quote callout, HTML card, link definition, Database double-click, and toolbar `.link-bar` checks in `tests/desktop/ui-consistency.js`.
- Passed Prettier, `git diff --check`, `npm run check` (TypeScript, ESLint, 85 unit tests), `npm run build`, and desktop suites `tests/desktop/ui-consistency.js`, `tests/desktop/editor-ui.js` (25/25), `tests/desktop/review-ui.js` (25/25), and `tests/desktop/native-ui.js` with disposable profiles.

### Live reorder previews and table grips

- Restore pointer-driven block movement in the native editor. The dragged block follows the pointer, neighbors slide into their new positions, and an accent line marks the destination. Escape, lost capture and window blur cancel the preview. Only release changes the document. Respect reduced motion and keep frontmatter fixed.
- Add row grips on the leading edge and column grips above each editable table. Support dragging and Alt with the corresponding arrow keys, including mirrored horizontal movement in RTL. Keep the header role in the first row and move rows or columns connected by merged cells as a group.
- Added merged-cell, width and header tests in `tests/unit/blocks.test.js`. Added `tests/desktop/reorder-ui.js` to measure the source and neighbor before release, verify cancellation, and check saved row and column order, Undo/Redo and Read-only mode in English and Persian tables.
- Passed the build, `npm run check` (84 tests), Prettier, `git diff --check` and the reorder, editor (25 scenarios) and UI consistency desktop suites. Center the formatted link before clicking in the UI check to avoid dismissing its controls during scrolling.

### Native editing and table movement

- Keep complex YAML values in a read-only preview and update individual properties in the YAML syntax tree. Preserve comments, nested data and nulls when another field changes. Ignore unchanged inputs and prevent accidental replacement of existing keys.
- Count inline atoms when matching typed math delimiters. Update the entire contiguous link across formatting changes and discard link edits on Escape.
- Resolve Markdown references and footnotes inside callouts using document definitions. Quote CRLF line endings once when projecting edited content.
- Keep a visible table grip outside the scrolling table in Live mode. Animate block grips on hover, focus and drag unless motion is disabled. Accept internal block moves over widgets while retaining frontmatter protection.
- Added callout edit and reopen coverage in `tests/unit/blocks.test.js`, grip motion checks in `tests/desktop/editor-ui.js`, and saved-file checks for YAML, mixed-format links, consecutive formulas and table drag and undo in `tests/desktop/ui-consistency.js`.
- Passed `npm run check` (83 tests), production build, Prettier on changed code and tests, `git diff --check`, `node tests/desktop/editor-ui.js` (25 scenarios) and `node tests/desktop/ui-consistency.js` with disposable profiles.

### Native UI/UX redesign, RTL alignment fixes, and configurable sidebar

- Consolidate design tokens and remove duplicate/legacy CodeMirror rules across `src/renderer/style.css`, `src/renderer/workspace.css`, `src/renderer/settings.css`, `src/renderer/pdf.css`, and `src/renderer/motion.css`, adopting logical inline spacing and unified light/dark surface contrast.
- Fix native ProseMirror text alignment and bidirectional direction handling in `src/editor/blocks/view.ts` and `src/editor/blocks/page.css`: resolve block and nested item/cell direction through `direction()` and `fallbackDirection()` instead of browser `dir="auto"`, keep code blocks strictly LTR with language badges, move `.block-handle` out of document flow so it never shifts RTL or LTR text, fix task checkbox logical margins, and apply `Vazirmatn` fallback on RTL editor blocks.
- Redesign the shared native toolbar in `src/editor/blocks/Toolbar.tsx`: restore the unified `.heading-menu` dropdown and `.paint-tool` color swatches, add logical group dividers and active `aria-pressed` states, fix swapped LTR/RTL pilcrow icons, and replace squished 30px table/code buttons with auto-width `.toolbar-pill` controls and a grouped Table actions menu.
- Replace the flat 23-item slash popover with a categorized, searchable `.slash-menu` in `src/editor/blocks/slashMenu.ts` and `src/editor/blocks/commands.ts` (making `Callout` insert an editable panel directly), fix RTL menu anchor alignment and localized tooltips in `src/renderer/menu.ts`, separate confirmation dialogs from searchable Command Palette / list pickers in `src/renderer/main.tsx`, and add visual grouping plus Obsidian-style configurable sidebar rail toggles in `src/renderer/Settings.tsx` (removing the dead `Smooth cursor` setting and consolidating single-item `History` and `Comments` tabs).
- Polish `FilesPanel.tsx`, `Panels.tsx` (clean indented `Outline`, localized `Backlinks`, aligned `Tags`, RTL-safe `Bookmarks` carets), `ReplacePanel.tsx`, `Study.tsx`, `PdfReader.tsx`, `objectBlock.ts`, `database.ts`, and `i18n.ts` with consistent `<bdi>` alignment for mixed Persian/English labels.
- Fix inline math tokens (`$x$`, `$y = x^2$`) breaking onto separate left-aligned lines in `src/editor/blocks/page.css` by keeping non-media `.spark-token` wrappers inline.
- Replace raw `Edit block` / `Code language` / `URL or note` modal dialogs in the native ProseMirror editor with non-modal floating contextual composers (`src/editor/blocks/composer.ts`) featuring live MathJax previews for inline and display equations, single-click formula and footnote editing with stripped delimiters, note suggestions for links, and a searchable `.code-picker` triggered from clickable `.code-block-card` headers and the shared toolbar.
- Convert remaining non-native/popup-edited blocks and workspace interactions into true native in-place UI/UX (`src/editor/blocks/nativeWidgets.ts`, `src/editor/blocks/interactions.ts`, `src/core/blockSchema.js`, `src/core/blockSession.js`, `src/core/richText.js`, `src/editor/database.ts`, `src/editor/objectBlock.ts`, `src/editor/Editor.tsx`, `src/renderer/FilesPanel.tsx`, `src/renderer/Settings.tsx`):
  - Parse imported `> [!kind] title` callouts into native editable ProseMirror `panel` nodes with inline type selector and title input, serializing cleanly back to Markdown callout syntax.
  - Render YAML frontmatter as a collapsible in-place Properties card while preserving untouched CRLF/LF bytes verbatim until edited.
  - Replace inline math, display equation, footnote definition, and Mermaid diagram popups with direct in-place editors (live MathJax SVG preview, `$...$` / `$$` typing triggers, inline `.fn-inline-input` footnote rows, and Preview / Split / Code Mermaid cards with native SVG labels).
  - Add direct Table `+` row and `+` column edge strips (`SparkTableView`), draggable center split grip for `Columns` (30%–70%), floating selection formatting toolbar (`.selection-toolbar`), inline link editor bar (`.link-bar`), unified ProseMirror right-click context menu, and `.block-handle` `Turn into` + `Alignment & direction` submenus.
  - Replace `Database` chained `ask()` popups with an inline column-creator form, column header sort/rename/delete menu, row delete buttons, and `Vault query` folder scope input; add hover-revealed controls and direct file upload to `Gallery`.
  - Streamline workspace chrome: move `Split right` into the active tab header next to labeled `ModeSwitch` (`Edit` / `Read`), compute status bar word/character counts from plain ProseMirror document text, format Local History timestamps with `Intl.DateTimeFormat`, hide raw `HTML` from the default unsearched slash menu, add inline file rename (`F2` / context menu) and searchable folder picker in `FilesPanel`, and hide non-functional AppImage update controls on packaged RPM / local builds (`canAutoUpdate`) while adding font presets and full Shortcuts documentation in `Settings`.
- Migrate and expand `tests/desktop/ui-consistency.js` for native Spark v3 (Bidi direction, inline math line flow, floating composer preview, clickable code-language picker, toolbar pill width, confirmation dialog cleanup, RTL menu alignment, searchable slash menu, configurable sidebar toggles, and all native in-place widgets), and align selectors in `tests/desktop/desktop-helper.js`, `tests/desktop/smoke.js`, `tests/desktop/reader.js`, `tests/desktop/review-ui.js`, and `tests/desktop/editor-ui.js`.

### Block movement caret preservation and YAML frontmatter locking (Phase 2A)

- Preserve exact intra-block caret offsets, selection ranges and selection direction (collapsed, forward and backward) across block moves in Persian RTL and English LTR paragraphs in `src/editor/blocks/commands.ts` (`createArrangeTransaction`, `mappedMoveSelection`), and isolate block arrange transactions into standalone Undo/Redo entries with `closeHistory`.
- Lock YAML frontmatter at top-level index 0 in `src/editor/blocks/commands.ts` (`isLockedFrontmatter`) and `src/editor/blocks/view.ts`: omit its `.block-handle` decoration, mark it `data-block-fixed="true"`, reject `move`, `delete` and `duplicate` on index 0, hide `Move up` for index 1 when preceded by YAML frontmatter, and reject keyboard (`Alt+ArrowUp`) or drag-and-drop moves onto/above frontmatter.
- Add focused unit coverage in `tests/unit/blocks.test.js` (RTL/LTR caret and directional selection preservation with Undo/Redo, and CRLF/LF/empty YAML frontmatter locking) and focused desktop edge-case scenarios in `tests/desktop/editor-ui.js` (selection range move + Undo/Redo, YAML drag-and-drop and block menu `Move up` locking).
- Verified `npm run check` (TypeScript, ESLint and 77 unit tests), `npm run build`, `git diff --check`, `node tests/desktop/native-ui.js` and two consecutive fresh-profile runs of `node tests/desktop/editor-ui.js` (`PASS=17 FAIL=7 BLOCKED=0 NOT_RUN=0`: all four target YAML/caret scenarios and both new edge-case scenarios pass with zero regressions; remaining 7 failures belong to Codex-owned areas).

### Native image resize bounds and wiki image alignment (Phase 2B)

- Resolve the real layout container width in `src/editor/media.ts` (`resizeContainerWidth`, `computeResizedWidth`) instead of reading `clientWidth` from `display: inline` ProseMirror token sections, fixing image resize grips collapsing images to `48px`.
- Support wiki image (`token`) alignment persistence and immediate visual updates in `src/editor/blocks/view.ts` and `src/editor/media.ts`: add an optional `changeAlign` callback on `wireImage` that updates the enclosing block's `alignment` attribute without overwriting alignment during subsequent resize/caption edits, inherit `text-align` on rendered wiki image tokens so alignment edits and Undo/Redo update visually immediately, and keep resize scale factors (`1x`, `2x`, `-1x`) synchronized with the active alignment.
- Add unit coverage for `computeResizedWidth` in `tests/unit/blocks.test.js` and a focused desktop scenario in `tests/desktop/editor-ui.js` covering centered wiki image 2x resize, Undo/Redo separation and reopen persistence.
- Verified `npm run check` (TypeScript, ESLint and 76 unit tests), `npm run build`, `git diff --check`, `npm run smoke` and two consecutive fresh-profile runs of `node tests/desktop/editor-ui.js` (`PASS=15 FAIL=8 BLOCKED=0 NOT_RUN=0`: all three baseline image alignment/resize failures and the new centered-resize/Undo scenario pass with zero regressions).

### Native desktop regression suites (Phase 1 migration)

- Add a shared desktop test harness in `tests/desktop/desktop-helper.js` for isolated native v3 vaults, disposable profiles, `SPARK_BINARY` launch support, condition-based disk persistence polling, temp directory cleanup and isolated scenario execution with aggregated failure reporting.
- Add a frozen native v3 fixture in `tests/fixtures/native-v3-refs.md.spark` generated from baseline `36876dd` and copied verbatim at runtime to test existing document compatibility without regenerating through `importDocument`.
- Migrate and harden `tests/desktop/editor-ui.js`, `tests/desktop/review-ui.js` and `tests/desktop/reader.js` for native Spark v3 (`.md.spark`) and ProseMirror: split YAML handle and keyboard locking checks, multiline CRLF and soft line break preservation checks (unedited and edited across drag, Undo/Redo and reopen), strict intra-block caret preservation on `Alt+ArrowUp` (Persian RTL) and `Alt+ArrowDown` (English LTR), `Escape` drag cancellation, exact target-cell alignment checks before and after edits, RTL table layout and navigation, split footnote rendering/preservation/definition-editing checks, split wiki image save vs visual-centering/reopen checks, standard image alignment checks, geometry-derived image resize expectations, independent sibling-paragraph and same-paragraph editing/reopen/export tests for reference links and footnotes on both freshly imported Markdown and the frozen v3 fixture, and independent Outline scrolling and `.jump-destination` cue checks across Live and Read-only modes.
- Verified `npm run check` (TypeScript, ESLint and 75 unit tests), `git diff --check`, `npm run build` and the four existing native desktop checks (`tests/desktop/native-ui.js`, `tests/desktop/profile.js`, `tests/desktop/text-layout.js`, `npm run smoke`).
- Two consecutive fresh-profile runs of each migrated suite return identical scenario-level counts with nonzero exit codes on genuine production regressions (total 36 PASS, 22 FAIL, 0 BLOCKED, 0 NOT RUN): `tests/desktop/editor-ui.js` (`PASS=11 FAIL=11 BLOCKED=0 NOT_RUN=0`), `tests/desktop/review-ui.js` (`PASS=18 FAIL=7 BLOCKED=0 NOT_RUN=0`), and `tests/desktop/reader.js` (`PASS=7 FAIL=4 BLOCKED=0 NOT_RUN=0`).

### Native Markdown preservation

- Resolve reference links and footnotes using document definitions. Recover unresolved references in unchanged v3 imports in memory, retain literal native text and keep reference widgets inline during editing.
- Preserve imported soft line endings through browser edits and retain blank-line separators on block moves. New gaps in CRLF notes use CRLF.
- Added `tests/unit/native-content.test.js` with an independent expected Markdown string for the frozen v3 fixture, escaped references, repeated edits and LF/CRLF moves. All 79 unit tests, type checks, lint, build and the 10,000-note benchmark passed. Desktop checks passed for all 25 review scenarios and both multi-line and all footnote cases in editor-ui. Seven editor-ui cases for block commands, YAML and images remain outside this branch.

### Native Outline navigation

- Scroll the actual destination block into view even when focus stays in the Outline or the editor is read-only. Show a temporary ProseMirror decoration on repeated jumps, including the reduced-motion cue, without writing the note or recording a history step.
- Verified the build, type checks, lint and all 11 desktop scenarios in `tests/desktop/reader.js`, including unchanged native files after navigation.

### Spark Blocks preview and native document version 3

- Replace the active CodeMirror editor with a ProseMirror block schema, node views, typed text marks, native tables, column and panel containers, a contextual toolbar, keyboard navigation, block handles and transaction history. Preserve literal pipe input. Support rich text and nested tables in columns. Restore editor focus for undo after a caption edit.
- Open Markdown vaults for separate-folder conversion only. Add full-vault portable export with collision protection. Preserve unedited source spelling, native IDs, structured history and rich file copies. Keep legacy controls for existing layout and plugin objects. Markdown remains in use for interoperability, indexing, selected previews and text-based workspace commands.
- Add the separately named Spark Blocks RPM target with a separate application profile. Legacy profile-only data is available during migration only when the current profile contains it. Editing a native note writes v3, which earlier builds cannot read. Preserve a separate copy of legacy native vaults.
- Add tests for persistence, literal syntax, layout preservation and portable export. Adapt the native, smoke, profile and text-layout desktop checks to the new editing surface. Verify TypeScript, lint, 75 unit tests, production build, native indexing of 10,000 notes and RPM digests. The older CodeMirror desktop fixtures still need migration and were not used as evidence of native feature parity.

### Native block editing and document version 2

- Store nested text, marks, lists, table rows and cells with their original delimiters. Keep existing native version 1 documents readable and upgrade them on edit. Upgraded notes require a version 2 reader.
- Keep native block identities through Live edits, Source switching and undo or redo. Validate the projected text and document identity before saving. Render native layouts and plugin data directly. Preserve source for opaque syntax.
- Click a native block handle to add a paragraph, duplicate, move or delete the block. Enter after ordinary prose starts a new paragraph. Preserve pipe-table shorthand.
- Extend `tests/unit/native.test.js` for nested edits, opaque syntax, CRLF, duplicated IDs, version upgrades and mismatched saves. Extend `tests/desktop/native-ui.js` for block menus, history, mode switching and on-disk identity. Support running it with `SPARK_BINARY`.
- Verified type checking, lint, 69 unit tests, production build, the 10,000-note benchmark and all 15 desktop suites. The native desktop test now waits for the actual converted path and saved file. One conversion timeout was not reproduced in five consecutive runs against the executable extracted from the local RPM. RPM digests verified.

### Native Spark vaults and Live blocks

- Add a versioned per-note block format with a reversible Markdown editing projection, separate vault conversion, import and portable export commands. Copy available vault-specific state from the active installation. Verify migrated link targets and preserve the original folder.
- Add Live columns, galleries, panels and plugin-defined host controls. Allow editing individual formatted text runs and link labels in table cells while preserving adjacent Markdown.
- Add native codec, migration, conflict, link and formatting tests in `tests/unit/native.test.js`. Exercise conversion, table label edits, layout, plugin fallback and reopening in `tests/desktop/native-ui.js`.
- Start newly selected empty folders in native mode. Keep existing Markdown vaults usable and provide a separate conversion command. Update the UI consistency test for the current heading label and export settings popover.
- Verified TypeScript, lint, 66 unit tests, production build and the 10,000-note indexing benchmark. Desktop checks passed for native migration and profile state, Markdown import and export, typed tables, Live editing, editor UI, text layout, lists, review, profiles, PDF reader, workspace, interaction, equations, code entry, smoke, UI consistency and spelling. The migration tests use a disposable profile on one device.

### Images in Live table cells

- Paste a clipboard image into a focused Live table cell or the first cell of a selected range. Save the image using the note's attachment settings and append a Markdown image reference to the cell's existing contents.
- Extend the Live desktop test to check rendered images, attachment bytes, Markdown preservation, range targeting, and Undo and Redo.
- Verified the test build, TypeScript, lint, formatting, visual unit tests, and the Live, editor UI, and list editing desktop tests under X11.

### Live equations and text selection

- Start an inline equation in Live with one dollar. Type TeX between the markers and press Tab, Enter, or the closing dollar to finish. Keep an empty pair from being parsed as a display fence. Remove the four-dollar shortcut for display equations and keep the toolbar, slash menu, and existing equation command.
- Increase the contrast of CodeMirror's text selection highlight in both themes. Double-click selection still covers the same word.
- Anchor the inline formula caret to the opening dollar when the closing dollar is virtual. Verify the caret sits between the delimiters in English and Persian text, including after deleting the draft expression.
- Update the Live, editor UI, equation, and smoke desktop checks for word selection, inline pairing, undo, Source mode, and display equation commands.
- Verified the production build, TypeScript, lint, formatting, focused equation and visual unit tests, and all four affected desktop checks under X11.
- Reproduced the draft caret outside the delimiters in Persian before the fix. Reran the production build, lint, formatting, type check, equation unit tests, and the equation desktop regression under X11.

### Live table paste and block type

- Turn copied HTML tables, tab-separated spreadsheet cells, and standalone Markdown tables into editable Live table blocks. Preserve cell line breaks and column positions, including blank slots for merged HTML cells. Keep a single undo entry for the paste.
- Show the active block's type in the shared Heading control, including heading levels and rendered blocks such as tables and callouts.
- Extend the visual unit tests and Live desktop regression checks for clipboard formats, context-menu paste, undo, Source mode, and block type changes.
- Verified the production build, TypeScript, lint and formatting for the changed files, visual unit tests, and the Live, editor UI, list editing, and interaction desktop tests under X11. The editor UI block-drag check also failed under Wayland on the pre-change snapshot.

### Continuous export preview

- Give Export a continuous, scrollable PDF page preview beside the editor. A compact toolbar contains the page count, zoom, theme chooser, page settings, and an export menu that saves the selected formats together.
- Reuse the PDF reader's lazy page renderer and return to the current page and zoom when the note is re-rendered.
- Extend desktop checks for continuous scrolling, zoom, theme selection, page jumps, and saving from the export menu. The production build, type check, lint, formatting, and desktop smoke, review, and PDF reader checks passed.

### Document export

- Redesign Export as one panel with live page previews and multiple format selection. Each action generates the selected PDF, HTML and Word files from one note and theme snapshot. Batch saves report filename collisions and keep existing files intact.
- Redesign the five existing themes and add Handout and Report. Store named presets in application preferences and keep the saved settings from existing profiles.
- Share measured pages between PDF and HTML, including footnotes beneath their references. Word uses editable native footnotes and its own layout. PDF-only comments remain an optional appendix.
- Extend desktop regression coverage for identical PDF and HTML pagination, repeated and oversized footnotes, Word references and theme styles, rapid edits before saving, preset persistence, source preservation, and retrying a batch with existing destination files.
- Verified the production build, type check, lint, formatting, 59 unit tests, and the desktop smoke, review, and profile checks. Verified native Word footnote placement by rendering the test DOCX in LibreOffice.

### Vault graph

- Replace Spark's graph model, layout worker, canvas and controls with the folder-based graph. Use its folder-first layout, filter highlighting, local neighborhoods, node dragging, wheel zoom, fit control, legend and options panel. The graph shows resolved vault links and supported attachments. Options now live in the graph, and folder folds still persist per vault.
- Connect the port to Spark's index, preferences, note and attachment viewers, and file tree. The graph follows Spark's theme, Persian interface direction and reduced-motion settings. Opening the graph or changing its options leaves note files untouched.
- Updated the graph unit tests for folder topology, collapsed links, local depth, attachments, and orphan filtering. Updated the desktop checks for filters, zoom and fit, option changes, persistent folding, navigation and Persian controls.
- Verified the production build, type check, targeted lint and formatting, five graph unit tests, and the list editing, UI consistency, desktop review and smoke checks.

### Workspace controls and menu consistency

- Give search and replacement their own active fields and keep the search query readable in narrow sidebars. Restore a hidden inspector from the graph in one click and offer the split command only when the active group can split.
- Localize the Tags command and export controls in Persian. Mirror graph controls and panel headers in the Persian workspace.
- Align popup surfaces and item colors across file, tab, editor, and command menus. Keep selected editor menu items readable with the custom accent and apply that accent to primary actions. Replace the native heading dropdown with an app menu, remove the toolbar Font and Size controls, and update both color indicators when a color changes. Let the toolbar wrap without clipping.
- Added a desktop regression for sidebar and toolbar layout, keyboard focus, split availability, menu themes, paint colors, right-to-left layout, and Persian labels. Updated the heading and editor checks, and kept both drag targets in view during the desktop review.
- The production build, formatting, type check, lint, 65 unit tests, 14 desktop scenarios, and the 10,000-note indexing benchmark passed.

### Workspace navigation

- Files remembers expanded folders for each vault, reveals the active note, and supports keyboard navigation and drag-and-drop moves. File operations continue to use Spark's link-update policy, history, and revision checks.
- Search groups results by note and supports quoted phrases, exclusions, regular expressions, and path, filename, tag, property, and line-type filters. Vault replacement previews changes and checks file revisions before writing them.
- Tags shows nested tags and note counts. Rename updates matching prose and YAML tags while preserving surrounding Markdown. Bookmarks supports named, nested groups, drag-and-drop ordering, and file and folder bookmarks that follow moves.
- Graph opens with Ctrl+G, supports a local toggle and path highlighting, and remembers folded folders. Folder and note menus open related notes or reveal files in the tree. The navigation rail includes today's note.
- Added search and graph model tests and extended the desktop review to cover navigation, folder persistence, scoped replacement, drag-and-drop moves, and nested bookmarks. Added a save regression for mixed line endings in source-range replacements.
- The production build, formatting, type check, lint, 65 unit tests, the desktop review, graph, workspace, interaction and smoke checks, and the 10,000-note benchmark passed.

### Spaces in Live headings

- Keep extra spaces at the start and end of Live heading text visible and editable. Hide the Markdown heading markers and their syntax separators at their exact source offsets.
- Extended the Live editing desktop test to cover heading spaces, caret geometry, deletion, and Undo.
- The production build, type check, focused lint, 23 unit tests, and both Live editing desktop tests passed.

### Source-backed Live editing

- Keep Live prose, headings, and lists on the same editable CodeMirror lines as the Markdown source. Decorative markup and rendered characters use parsed source offsets. Ordinary mouse and keyboard selections use their exact ranges, while the marquee still selects whole blocks.
- Route deletion next to hidden markup and formatting repairs through a single source transaction that preserves Undo history. Rich previews keep their controls and offer Edit Markdown for editing their original source range.
- Added regression checks for cross-block replacement, forward and backward deletion, escaped characters, rich-block editing, and restoration of the original range on Undo. Updated desktop checks for the source-backed text surface.
- The production build, type check, lint, 58 unit tests, the desktop editing and workspace suites, the application smoke test, and the 10,000-note indexing benchmark passed.

### Escaped attachment paths

- Resolve printable percent escapes in local Markdown image and PDF references before reading attachments that have not reached the vault index. Preserve literal percent signs and plus signs in filenames, and keep attachment paths inside the vault.
- Added unit and desktop smoke coverage for encoded spaces, punctuation, Persian filenames and literal percent escapes. Verified rendering and HTML export without direct requests for the unresolved attachment URLs.

### Context menus and Setext heading editing

- Context menu branches open beside their parent menu with pointer and keyboard navigation. Font and Size use the same compact, theme-aware popup as the context menu.
- Keep the block drag grip at a fixed size independent of heading typography. In Live, the caret can reach and delete the underline of a Setext heading such as a text line followed by a single dash.
- Extended the editor, workspace and list editing desktop checks to cover submenu navigation in both interface directions, themed formatting choices, the heading grip, and deleting the dash in Live.
- The production build, type check, targeted lint and formatting, 19 unit tests, and the editor, list editing, workspace and spelling desktop checks passed. The text layout check also passed during development.
- Verified the packaged Linux AppImage with the smoke test and checked the RPM digests.

### Live marquee selection

- Drag from the empty margin or space between blocks in Live to draw a blue rectangle and select the intersecting blocks. The editor scrolls at the viewport edge. Escape cancels the drag or clears the selection. Dragging directly over text continues to select text.
- Extended the workspace desktop check to cover one and multiple blocks, cancellation, copy, a text-only drag, and selection while scrolling a long Markdown note.
- The production build, type check, targeted lint and formatting, 19 unit tests, and the workspace and text layout desktop checks passed.
- Built Linux x86-64 AppImage and RPM packages. The packaged AppImage smoke test and RPM digest verification passed.

### Live selection margins

- Keep multi-line text highlighting inside the Live editor's text column, clear of the block handle and page margins. The selection still uses the same Markdown ranges.
- Extended the text-layout desktop check to cover the selection bounds for English and Persian notes at different window widths.
- The production build, type check, targeted lint and formatting, 19 unit tests, and the text layout and workspace desktop checks passed.

### Live preview context menu and list editing

- Right-click Live preview text, links, images and block handles for editing, formatting, insertion and block actions. Live shows spelling suggestions in the same menu. Tables retain their cell menu, and the Read-only preview offers selection and copy actions.
- Empty bullet, numbered and task items can receive focus. Enter exits an empty item, and Backspace at the start of a list item removes its marker. The editor keeps the neighboring Markdown intact and records the change for Undo.
- Extended the editor, list editing and spelling desktop checks to cover the context menu, clipboard actions, Markdown edits with Undo, and empty list items with Enter and Backspace.
- The production build, type check, targeted lint and formatting, 19 unit tests, and the editor, list editing, spelling and code entry desktop checks passed. Code entry passed on a standalone rerun after a timeout while returning a code block to its rendered state.

### Live block editing

- Live shows the active block boundary and drag handle during typing. Dragging previews the insertion point, and Alt+Up and Alt+Down move the active block from the editor. After a move, the caret or selection follows the text. Undo treats the move as a separate edit.
- Reordering moves the original Markdown, preserves indentation and existing spacing where possible, and keeps YAML frontmatter at the start. Spark adds a blank line where needed to keep neighboring blocks separate and rejects moves that would still change their structure.
- Extended `tests/unit/core.test.js` and `tests/desktop/editor-ui.js` for Markdown block boundaries, drag cancellation, Undo and Redo, and pointer and keyboard reordering of a note with English and Persian text, a checklist, and CRLF line endings.
- The production build, type check, targeted lint and formatting, 19 unit tests, and the editor, list editing, and workspace desktop checks passed.

### File tree and spelling suggestions

- Rename changes the name in the current folder and preserves file extensions. Move to folder takes an existing vault folder and keeps the original name. Both actions use the existing history transfer and link update policy.
- The file tree offers New folder inside, Copy relative path and Copy link. Extended the file and desktop review tests to cover rename validation, link updates, move, clipboard text, subfolder creation and Markdown byte preservation.
- Enable Spell check in Editor settings to underline misspellings in Live and Source. Right-click an underlined word and choose a suggestion to replace it with an undoable edit. Electron can download the English and Persian dictionaries on first use. Checking and suggestions use the local dictionaries.
- Added `tests/desktop/spelling-ui.js` for English and Persian suggestions, Live and Source edits, Undo, Read-only behavior, and preservation of Markdown and CRLF line endings.
- The production build, type check, targeted lint and formatting checks, 20 component unit tests, and the spelling, review, editor and reader desktop checks passed. The reader passed on a standalone rerun after the first PDF text-highlight check timed out.

### File moves, workspace recovery and search

- File and folder moves retain outgoing relative link destinations and transfer existing local versions to their new paths. Field edits recognize empty LF and CRLF YAML headers and preserve the body. Covered in `tests/unit/review.test.js`.
- Closing the workspace freezes input during the final save and unlocks on failure. Closing a tab releases its buffer after saving and retains unsaved edits on failure. Covered in `tests/unit/store.test.js`.
- The search worker reports whether more than 500 matching lines exist. The sidebar distinguishes pending, empty and truncated results in both interface languages. Covered in `tests/unit/review.test.js` and `tests/desktop/review-ui.js`.
- The Electron review test moves a note between folders with duplicate target names, closes its tab, removes the file externally and checks the final edit on disk after closing the window. History tests also cover rollback if another application creates the destination during the move.
- Formatting, type checking, lint, 51 unit tests, the production build and the 10,000-note benchmark passed. All 11 desktop suites passed, including an isolated rerun of `tests/desktop/code-entry.js` after an extra character appeared during the first typing check.

### Outline and PDF jump destinations

- Choosing a heading in the outline marks its rendered block or editor line for 900 milliseconds. Repeated jumps to the same offset renew the cue in Live, Source and Read-only modes.
- Jumping to a PDF annotation marks all its rectangles once its page is available. Page redraws preserve the remaining cue time without scrolling again. Both viewers show a temporary static outline when motion is disabled.
- Extended the reader desktop test with a distant Persian heading, repeated jumps, PDF page navigation, reduced motion and a Markdown byte comparison. The desktop test, core and review unit tests, production build, type check, targeted lint and formatting checks passed.

### Note tabs

- Middle-click a note tab to close it. The workspace uses Dockview's React tab header, which handles middle-click through the same close action as the tab's close button.
- Extended the interaction desktop test to cover closing a background tab, a tab in a split view and the last tab. The interaction and workspace desktop tests, cards unit tests, production build, type check, targeted lint and formatting checks passed.

### Explorer and flashcard motion

- Folder disclosure buttons expose their expanded state, rotate their caret in either interface direction and fade in the opened branch. Collapsed branches are removed immediately.
- Flashcards fade in when the current card changes. Revealing the answer animates the answer alone. Both interactions respect Spark's animation preference and system reduced motion.
- Extended the workspace desktop test to check folder expansion, keyboard collapse, live reduced-motion changes, disabled answer motion and progression to the next card. The workspace and interaction desktop tests passed with temporary vaults and profiles. The cards unit tests, production build, type check, targeted lint and formatting checks also passed.

### Contributor workflow

- Run tests by affected component for routine changes. Record changes and verification in this file. The Linux pull request check now looks for this changelog when source files change. Verified the migrated entries, documentation links, test paths and workflow syntax. Exercised the pull request check with four sample file lists.

### Save safety, Markdown fidelity and workspace recovery

- The main process separates native vault selection from activation. The renderer freezes input during the final flush, keeps the current document map when reselecting a vault, and rejects stale loads and autosaves. Note reads carry their vault path and original revision. Validate both for saves and YAML edits. Parse and validate a candidate preferences file before changing the local registry. The file service rechecks the revision after staging the replacement and uses exclusive publication for new copies. External writes between the last check and rename remain possible without a cooperative lock.
- The editor shows pending, saving, saved, conflict and failed states. Preserve unsaved text on failure and expose Retry even with the status bar hidden. Restore the edited history text. Keep LF offsets in editor buffers, heading and line navigation, and search results while hashing the original bytes and preserving CRLF on disk.
- Markdown blocks carry an inner type and body offset for directives. Use parsed list item offsets for task controls, parsed mark boundaries for bold and italic, and document definitions for reference links in active and rendered blocks. Verify renamed targets against one post-move index per operation and replace only HTML attribute values. Restrict database editing to its own Live fence. Query rows retain the revision shown to the user.
- Preserve query, path and regex mode between sidebar visits. Versioned bookmarks reopen those settings and legacy searches remain readable. Filter excluded paths in the worker before applying the hit cap. Invalid patterns clear stale hits. Filtered file rows show parent paths and unsupported attachments offer a folder action. Use native modal dialogs and physical shortcut fallbacks on Persian layouts.
- Keep comment drafts in device-local storage per vault and note until submitted or discarded. Recollect cards when indexing changes and retain the current card when possible. Escape closes focused PDF search. PDF preview pages are clamped independently of printable bytes. Export every selected database choice and preserve content around embedded tables in Word.
- Run npm run check for tests/unit/review.test.js and tests/unit/store.test.js. They cover concurrent disk changes, rename resolution, reference definitions, directive tables, tasks, formatting, exclusions, CRLF navigation, retries and vault changes. After building, run node tests/desktop/review-ui.js with a disposable profile for the cross-feature desktop regressions, including invalid profiles, stale query rows, embeds, restore, drafts, dialogs, shortcuts, indexing, search, attachments and export. Run node tests/desktop/reader.js for PDF search dismissal and npm run benchmark for indexing.

### Stable text when entering Live editing

- Keep the rendered list markers in src/core/render.ts and editable rows in src/editor/visual.ts on the same first-line gutter in src/renderer/workspace.css. Count blank lines from Markdown positions. Ignore HTML formatting newlines around list paragraphs and keep checkbox spacing independent of generated separator spaces.
- Replace leading block indentation in the display only. Preserve original offsets for editing and saving. Match Latin runs within visible spans so hidden link syntax cannot reorder punctuation in Persian paragraphs.
- After building, run node tests/desktop/text-layout.js in a graphical session. It compares glyph and marker positions before and after a click at three widths and checks the original Markdown bytes in a temporary vault.

### Graph drag feedback and fixed vault root

- In src/renderer/canvasGraph.ts the root stays at its layout position. Clicking it still fits the view. Dragging it changes neither placement nor camera. Background panning and zoom still move the view.
- Draw the dragged node last with a steady outline and prioritize its label. Graph.tsx keeps the D3 layout worker alive for the current topology. Each drag updates a manual placement immediately and reheats the simulation. Link forces, repulsion and collision move unpinned nodes around the fixed root. The camera stays still until the user pans, zooms, fits or resizes.
- canvasGraph.ts requests at most one worker tick at a time, coalesces pointer positions and stops requesting frames once the simulation cools. Coordinate buffers follow graph export order. With reduced motion or animations disabled, only the dragged node moves.
- After building, run node tests/desktop/list-editing.js with a disposable profile. It compares folder coordinates while dragging a note and after release, checks that the layout settles, and covers root stability, reduced motion and repeatable camera fit.

### Live graph motion and navigation

- Graph.tsx provides a bilingual Live toggle for ambient motion. canvasGraph.ts adds a small bounded drift in screen coordinates to graphs with 2–800 nodes. Freeze that drift on hover and during interaction. Skip idle redraws for larger graphs. Respect system reduced motion and Spark's animation preference, including changes while the panel is open.
- Only the latest placement remains fixed during interactive simulation. Starting another drag releases the previous node. layout.worker.js transfers capped pointer momentum to direct neighbors before integrating link, collision and repulsion forces. The vault root stays fixed. The renderer submits the first move immediately and coalesces subsequent moves while the worker is busy.
- Branch colors distinguish hierarchy from cross-links. Show a star at the root, emphasize folder labels, fade unrelated nodes and animate the selected links during movement. Zoom around the pointer and ease back to the fitted bounds. Dispose animation callbacks, timers and observers with the canvas.
- tests/unit/graph.test.js drives the worker through consecutive drags and checks neighbor movement, release, root position and cooling. Run tests/desktop/list-editing.js on a disposable packaged profile to check live and paused rendering, dragging, settling, reduced motion and zoom.

### Folding graph branches in place

- Graph.tsx snapshots the latest displayed world coordinates before a folder toggle. Reuse the canvas, camera, zoom, pan and stable ambient phases. Initialize the replacement worker from the cached coordinates without a settling pass. Other topology and physics changes still use the normal layout pipeline.
- graphFold.ts keeps outgoing nodes and edges in a temporary scene and finds the nearest surviving ancestor for nested paths. canvasGraph.ts interpolates position, size and opacity over 320 ms. Ignore transitioning children during hit testing. A reversal starts at the last rendered fraction. Reduced motion applies the new topology immediately.
- tests/unit/graph.test.js covers nested folding and reversal. Run node tests/desktop/list-editing.js after building for individual and bulk toggles, animation, canvas identity, unchanged folder anchors and pixel-identical restoration after zoom and pan.

## Version history

### Initial design

Initial design covers local vaults, separate shared preferences, a dockable shell, Markdown editing and export. Test boundaries include file conflicts, links, bidirectionality, plugins and output fidelity.

### Implementation record for 1.0.0

- Main and preload implement a standard secure application origin, guarded IPC, isolated print jobs, a separate local profile, shared preference selection, SDK storage, automatic update hooks, a native trash command and local history. Startup now registers a ready callback so the Electron loader can finish before windows are created. The smoke test exercises a disposable profile and a detached outline.
- The watcher builds one transactional FTS index per vault. Link lookup, YAML fields, tags and folder edges feed search, graph and dynamic tables. Run the benchmark after changing indexing. The core suite covers Persian normalization, ambiguous names, alias and page targets, and source-aware renaming that preserves code examples.
- Editor controls operate on source offsets. Live widgets capture their mode when created so switching to Read-only disables checkboxes. Keep active-source selection and view history when changing modes. The desktop suite checks toggling bold twice, tasks, slash insertion, row persistence, file reload and concurrent edits.
- Revision hashes and local history protect changed files. Preserve CRLF and existing file permissions during atomic replacement. File tests include conflicts, directory overlap, symlink rejection and line endings.
- Export uses MathJax SVG and safe top-level equation splitting. The MathJax version constant is supplied at build time to avoid dynamic evaluation. The desktop suite checks long math, image embedding, PDF output, HTML notes, Word footnote XML and Office Math XML. Use the export preview to check theme and margin changes.
- The plugin SDK now supports command registration, text panels, event subscriptions, Markdown links, custom fences, slash templates, scoped storage and shared settings. The example date command runs in the desktop suite.
- Workflow checks include type checking, lint, Vitest, indexing and packaged smoke tests. A pull request changing source must include this file. Manual release testing still requires a GitHub repository with two tagged versions.

The graph uses a Canvas 2D renderer when WebGL 2 is unavailable. It consumes the same worker layout and supports wheel zoom, panning and navigation. Exercise packaged smoke with GPU acceleration disabled. The plugin installer accepts a local .spark-plugin JSON bundle alongside folders and validates the same manifest for both.

The packaged desktop suite also covers the four-dollar formula prompt, dynamic YAML cell edits and Keep both. Run node tests/desktop/profile.js after building to exercise two fresh profiles, native folder selection through test dialogs, shared bookmarks and theme, RTL controls, local layout persistence and the absence of vault metadata. This uses shared local directories and does not exercise a third-party sync transport.

### Interface and visual editing in 1.0.1

The renderer now owns a themed workspace stylesheet, vault filter, welcome page and grouped editor toolbar. The editor popover module places non-modal composers within the current CodeMirror pane, tracking scroll, resize and detached windows. Escape dismisses a draft. Always check its source revision before committing. A single CodeMirror transaction updates the footnote definition and reference together.

The media module owns upload naming, caption editing, placement, resize and zoom. Store presentation in the embed and block directives. Never overwrite the original attachment when replacing a picture. The table module handles DOM focus, menus and keyboard commands. Its pure table model handles alignment, escaped pipes, moving columns and expanding clipboard data. Keep editor controls out of the export renderer. Read-only mode permits image zoom but never modifying the content.

Run npm run check and node tests/desktop/editor-ui.js after a build. The UI test exercises formula cancellation, inline editing, media captions and resizing, table focus, sorting, dimensions and read-only safeguards. Run npm run package:rpm on Fedora to generate and digest-check the desktop package with rpmbuild, desktop-file-validate and rpm.

Keep the caret after the new footnote reference when appending both markers at the same offset. The Persian fixture verifies that subsequent table insertion leaves the reference attached to its sentence and the definition below the table. Shift-click selects a cell range, with clipboard and clearing operations scoped to that range.

### 1.0.2 — visual editing and fixed tools

- The visual editor maps parsed Markdown to CodeMirror marks, atomic hidden delimiters, per-line direction and inline controls. Keep the four-dollar shortcut available before committing a math block. Use Source for structural edits. Table inputs preserve the surrounding markup of a contiguous label. The Electron list-editing fixture checks mixed Persian and English, list continuation, formatting, link edits and undo.
- Only note tabs live inside Dockview. Each group owns a mode switch. The shell routes fixed sidebars, inspectors and central tools separately, restores saved sidebar choices and removes legacy tool tabs on load. The smoke suite checks panel toggling, detaching a note with its outline left behind and graph controls.
- graphModel.js derives the visible graph from the immutable vault snapshot. Folding folders redirects crossing edges. Graph.tsx owns graph options and the layout worker. canvasGraph.ts handles interaction, label placement and painting on both software and hardware accelerated systems. Run the graph model tests and the folder collapse and expand checks in tests/desktop/list-editing.js when changing this pipeline.

Editing the displayed name of an unaliased wiki link creates an alias in one transaction. Never rename its destination on a label edit. Exclude table header buttons from visible values and clipboard text. The list-editing and editor-ui fixtures exercise these cases.

Resolve initial pointer positions against visible text, skipping matches inside hidden link destinations. The rich-text fixture returns to rendered mode before clicking a label also used as an earlier destination.

### 1.0.3 — graph stability, visual editing, preferences and motion

- The layout worker computes bounded ForceAtlas2 passes off screen. Graph.tsx keys layout by topology and physics, caches positions and keeps manual placements independent of the camera. canvasGraph.ts coalesces pointer updates and computes framing from the displayed positions. Refit on request or resize. Keep cosmetic changes out of the layout key. graphModel.js applies local distance before searching, including exact tag matches. tests/unit/graph.test.js checks model behavior. tests/desktop/list-editing.js compares settled pixels, canvas identity and dragged positions after zoom and fit.
- selection.js reconstructs boundaries of partially selected formatting using paired ranges from visual.ts. Clipboard filtering preserves inline object payloads. Treat only standalone media as whole-block widgets. tableModel.js locates visible cell text using syntax tree offsets. tests/unit/visual.test.js and tests/desktop/workspace.js cover editing and clipboard regressions.
- Editor.tsx exposes one SharedToolbar above the dock, bound to the active editor registry. slash.ts uses the caret-anchored popover and never saves the search string. Keep command IDs independent of translated labels. drag.ts moves rendered blocks under pointer capture. It measures siblings before visual translation, commits a single source transaction on release, and supports cancellation and keyboard movement. motion.css respects reduced motion and the separate caret option.
- Settings.tsx owns searchable bilingual settings and settings.css owns their layout. The shell sets theme, interface scale, editor defaults, appearance and navigation preferences. File paths remain vault relative and validated in the main process. Profiles store preferences. Snapshots can be disabled without deleting history. Export defaults apply to new export panels. daily.ts creates notes exclusively and appends quick captures through the active buffer. The shortcuts run while Spark has focus.
- Study.tsx stores device-local comments per vault and path, and review progress per vault and card digest, outside the vault. cards.js provides the lightweight review schedule. The scheduler uses learning steps and exponential recall intervals, not FSRS. Comment export is opt-in and limited to PDF. tests/unit/cards.test.js covers card parsing and scheduling. tests/desktop/workspace.js covers reordering, slash arguments, settings, motion, capture, comments and review. Run it alongside the list-editing, editor-ui, smoke and profile suites with SPARK_BINARY pointing to the extracted RPM.

### 1.0.4 — text history, selection, sidebar and vault graph

- Editor.tsx uses the history provided by CodeMirror minimalSetup. history.ts isolates commands and separates typing from forward and backward deletion. Keep native undo in form fields. Test immediate Backspace, toolbar edits, redo and a physical KeyZ with a Persian key value in tests/desktop/interaction.js.
- In Live mode, blockSelection.ts maps rendered text endpoints back to source offsets and expands cross-block selections to Markdown block boundaries. live.ts and visual.ts share block indices between rendered widgets and editable lines. Keep controls, tables, grip gestures and read-only content outside the gesture. tests/desktop/interaction.js checks replacement, multi-block deletion and undo.
- main.tsx stores the sidebar width in each vault layout outside the vault. Drag the inner edge, use the separator arrow keys or double-click to reset. Dockview pointer dragging stays in the document grid. Split right moves the active tab within the window. Only an explicit palette action detaches a note. Test sidebar resizing and tab dragging in tests/desktop/interaction.js and explicit detachment in tests/desktop/smoke.js.
- graphModel.js derives branch colors, descendant counts and a synthetic vault root from indexed paths. Web destinations, missing links and attachment branches are optional. layout.worker.js now settles D3 forces off screen, with stronger folder links and a centered root. canvasGraph.ts distinguishes folder, note, tag and file shapes. tests/unit/graph.test.js checks root membership, branch colors, isolation and attachment filtering. tests/desktop/list-editing.js checks the stable camera and folder controls.
- Ignore sub-three-pixel pointer movement when selecting text in widgets. Chromium rounds mouseup and pointerdown coordinates differently. tests/desktop/list-editing.js checks that inserting a character into a link preserves every original character.

### 1.0.5 — document stability, navigation, PDF and direction

- measure.ts keeps last measured heights per note and block index, validates the body before reuse and observes mounted widgets. CodeMirror alone adjusts the scroll anchor. render.ts shares up to 16 asset promises per index snapshot, waits for decoding and destroys embedded PDF resources on failure. tests/desktop/reader.js checks changes above the viewport and virtualized end-to-start navigation.
- bidi.js uses first-strong and mixed-script word rules and isolates trailing Latin punctuation. sourceDirection.ts handles source lines, fences and direction directives. visual.ts supplies CodeMirror isolation ranges. render.ts applies equivalent HTML isolates, row and table direction. Keep paragraph width, wrapping, heading letter spacing and code padding aligned in workspace.css. Use the glyph comparison in tests/desktop/reader.js and mixed-script tests in tests/unit/core.test.js. Column movement respects physical left and right in RTL tables.
- markdown.js resolves absolute vault paths only against known entries. Keep the vault root in every lookup, preserve line suffixes on rename and keep explicit folder paths independent of ambiguous short names. store.ts handles line, heading and PDF jumps. The editable link carries its parsed target. Test both widget and active links in tests/desktop/reader.js. Run npm run benchmark after indexer changes.
- main.tsx restores legacy detached documents into the main grid. application.js denies child windows requested by web content. Public popout resources and palette detachment were removed. The hidden main-process print job remains separate. Files and folders use menu.ts for right-click and ellipsis actions. The vault picker and PDF text actions also use it. Document tabs use a restricted Dockview context menu. Table cells retain the editor-anchored menu. Test with tests/desktop/smoke.js, tests/desktop/reader.js, tests/desktop/interaction.js and tests/desktop/editor-ui.js.
- PdfReader.tsx provides a continuous viewer and tools. pdfViewer.ts owns PDF.js, search, resize and disposal. Vite bundles offline character maps and standard fonts. pdfAnnotations.ts stores geometry as page fractions. Current page and annotations are local to the device, vault ID and PDF path in renderer storage. Opening a linked annotation should scroll only once. The reader never writes the PDF or adds vault metadata. tests/desktop/reader.js generates a disposable three-page PDF and checks jumps, text highlighting, region selection, notes, zoom, search and reopening.
- Match CodeMirror's break-spaces wrapping for inactive paragraphs too. A pre-wrap paragraph may fit a trailing space that moves a word to the next line on activation. tests/desktop/reader.js compares grapheme positions at widths of 820, 1180 and 1540 CSS pixels.
- tests/desktop/workspace.js waits for a stable, hit-testable block handle before dragging so a window manager resize cannot move the target between rendering and pointer-down.

### 1.0.6 — Heading entry and bidirectional tables

- The shared Markdown parser preserves a bare run of one to six hashes as a paragraph without rewriting the file. Live uses its own visual marks, leaving CodeMirror Markdown highlighting to Source. Keep Markdown keyboard commands in Live so Enter continues lists and nested quotes. The list-editing suite checks Persian list continuation. A space activates the heading. At its start another hash increases the level up to six, while Backspace on an empty heading restores the visible prefix. The core and interaction tests cover incremental typing, blur, editing the level, Persian content and literal examples.
- The table wrapper and column handles follow the table direction independently of cell text. In RTL the add control sits outside the left edge and the header reserves space on the left. Both menu moves and drag releases preserve horizontal scroll and animate cells from their previous viewport positions. Respect reduced motion and disabled animations. The editor UI suite checks both layouts and moves mixed-script columns in both directions.

### 1.0.7 — Inline and display equations

- src/editor/equations.ts owns formula insertion and editing. Match parsed math nodes to rendered controls by position and content, never by a text search. Skip ambiguous matches, embedded notes and read-only views. Keep existing delimiter lengths and surrounding Markdown. visual.ts wires active inline widgets and live.ts wires inactive blocks. Editing a formula puts the caret after the edited range.
- Both the shared toolbar and slash menu offer inline and display math. In Live, Ctrl or Cmd with M opens the inline editor. Adding Shift opens display math. Match the physical key for Persian keyboards. The anchored composer previews in the chosen math style, keeps the caret at the end of existing TeX and cancels without replacing the formula.
- A partial double-dollar expression at the start of a line must remain editable. Mask its opener for Live block discovery only, never for persistence. The four-dollar shortcut separates a display equation from neighboring text. tests/desktop/editor-ui.js exercises equal expressions, active and inactive edits, cancellation, keyboard and toolbar insertion, continued typing and read-only behavior. tests/desktop/smoke.js covers the display shortcut and export.
- Separate adjacent inline markers to prevent merged delimiters. All new display equations leave an editable paragraph after the fence, reusing an existing blank line when possible. Chromium cannot accept text at the end of a block-only document. The smoke test checks continued Persian typing at the end of a new equation.
- tests/desktop/interaction.js waits for the second editor to mount after Split right before counting visible panels.

### 1.0.8 — Direct formula entry

- In Live, startTypedEquation in equations.ts recognizes a second dollar outside code, drains the temporary opener without adding a history event and starts a draft at the original insertion point. The draft stays outside the Markdown until accepted. This replaces the temporary document projection used for incomplete fences. Source retains literal input.
- popover.ts places a single row at the inline formula or caret with the preview beneath it. Two further dollars on an empty typed draft switch to display mode. A closing pair after TeX, Enter or Tab accepts. Escape cancels. Pasting a wrapped expression into the field strips its outer markers. Resuming after an edited display equation uses the next paragraph.
- tests/desktop/editor-ui.js checks pending drafts on disk, Persian continuation after Tab, cancellation and uninterrupted double-dollar typing. tests/desktop/smoke.js covers four-dollar entry and typing after the display block.
- The display input grows for multiline TeX up to 190 CSS pixels. The editor UI test undoes and redoes a typed formula before continuing a Persian sentence, checking that undo does not restore the opener.

### 1.0.9 — Preserve Markdown during formula entry

- equationText.js normalizes line breaks to spaces only for inline TeX. The composer applies this on paste and submission. Strip clipboard delimiters only for a single complete parsed expression or a closed display fence. Pasting multiple expressions must not trigger keyboard completion.
- equations.ts tracks the first newly typed dollar with a CodeMirror annotation and state field. Only remove the unsaved starter, including its temporary separator. Never consume a dollar from a loaded or saved note. Separate a new marker from an adjacent expression so the first equation stays rendered. visual.ts leaves a temporary match with a later currency sign editable until the next keystroke.
- tests/unit/equation-text.test.js checks complete and partial wrappers, multiline paste and paragraph boundaries. Run tests/desktop/equations.js with a disposable Electron profile to check saved currency symbols after Escape, clipboard fragments, adjacent equations, display shortcuts and undo.

### 1.0.10 — Paired punctuation and code language selection

- Editor.tsx enables CodeMirror bracket and quote completion, including guillemets, unless the existing autoPair preference is explicitly off. Settings.tsx exposes the same default. In Live, codeEntry.ts adds inline backtick pairing, skipping an existing partner, selection wrapping and entry from three backticks or tildes on an empty line. Ignore escaped input and keep slash commands out of code. Source retains direct fence editing.
- codeLanguages.js uses Shiki's bundled grammar names and aliases and Spark's assembly identifiers. codeEntry.ts owns keyboard filtering, insertion and language edits. live.ts shares insertion with /code and /code language. Both rendered blocks and active opening lines use CodeLanguage. Its format.language transaction replaces only the language token and preserves fence width, metadata and body. Unknown identifiers fall back to plain text in render.ts. Read-only and exported content have no picker.
- tests/unit/code-languages.test.js checks aliases and opening offsets. tests/desktop/code-entry.js covers typed and slash insertion, inline typing, literal paths, changing the active language, and preserving tilde fences and metadata while editing a rendered block.
- Fence recognition accepts individual keystrokes or a complete three-character input. The code entry test also checks the actual auto-inserted partner, wrapping a selection and disabling pairing from settings.
- tests/desktop/list-editing.js positions the pointer on the final glyph before pressing End. On narrow desktops the last Persian word wraps onto another visual row, and End correctly moves to the end of the current row.

### 1.0.11 — Formula shortcuts and stable code editing

- equations.ts tracks the first dollar independently of autosave. A tagged opener that was saved while the user paused is replaced only upon confirmation. Cancellation preserves the saved content. A loaded currency marker has no tag. Preserve the tag during redundant selection updates, and clear it on cursor movement, document edits or reconfiguration. Two dollars open inline math and four open display math, including grouped text input. tests/desktop/equations.js pauses after the first, second and third dollar and verifies saved Markdown, visible text, cancellation and continued typing.
- BlockWidget.updateDOM reuses unchanged blocks and binds their controls to current offsets and source. Compare the raw block, type, mode, selection and index. Invalidate references if their definitions change. The DOM binding is local to the wrapper so a transaction never mutates an old editor state. Rendered language controls and equation editors resolve offsets on demand. tests/desktop/code-entry.js checks the active code line, language button, neighboring DOM nodes and scroll while typing, then renames the language of a shifted neighbor.
- Undo and redo after delayed confirmation use the same history boundary as fast typing. The equation suite checks this and a complete four-dollar input in one event. Widget reuse compares both footnote numbering and definitions with the renderer's shared parser.

### 1.0.12 — Convert a selection to inline math

- live.ts intercepts a single dollar on a nonempty Live selection before ordinary replacement. Physical keys and text input share the same command. Keep code, Source, Read-only and empty-caret shortcuts independent. Commit in one undo step and move the caret beyond the rendered expression.
- equationText.js keeps surrounding spaces and enclosing marks outside the replacement. Validate the exact parsed range, using double dollars if a preceding price would consume a single marker. Leave unsupported selections intact and explain the single-line constraint.
- tests/unit/equation-text.test.js covers protected markup, whitespace, currency and Persian text. tests/desktop/equations.js checks Shift+Digit4 on a backwards keyboard selection, immediate rendering, undo, right-to-left mouse selection inside Persian text and typing after the result.
