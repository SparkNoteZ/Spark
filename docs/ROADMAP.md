# Spark Roadmap — Native Data Independence & Legacy Cleanup

This roadmap plans four focused one-week sprints to complete **Phase 4 (Native Data Independence)** and remove the remaining legacy CodeMirror editor code from Spark. Each sprint delivers one complete, independently verified vertical slice with unit tests, desktop integration checks, Persian/English RTL parity, and a `docs/CHANGELOG.md` entry.

## Guiding Invariants

Every sprint must preserve the following product contracts from [DEVELOPMENT.md](DEVELOPMENT.md) and [ARCHITECTURE.md](ARCHITECTURE.md):

- **Document compatibility:** Native version 3 (`.md.spark`) is the active format. Existing version 1 and version 2 notes must remain readable and upgrade cleanly on edit without silent data loss.
- **Markdown as an interoperability boundary only:** Markdown import (`Import Markdown`, `Convert vault to Spark`) and portable export (`Export Markdown`, `Export vault as Markdown`) remain supported, but day-to-day indexing, link updates, search/replace, field edits, previews, and document export must traverse the native v3 tree directly.
- **Structure and identity preservation:** Automated mutations (renaming linked notes, renaming tags, vault replace, YAML field edits) must preserve block IDs, column splits, panels/callouts, merged table cells, inline marks, plugin object data, and literal text that happens to resemble Markdown syntax (for example, `| |`, `##`, or `[[text]]`).
- **Performance budget:** The 10,000-note indexing and query benchmark (`npm run benchmark`) must remain at or better than the current baseline (~8s initial index / ~1.5ms search).
- **Offline and local-first:** No network calls, no execution of vault content, and all tests run against disposable profiles and temporary vaults.

## Sprint Overview

| Sprint | Duration | Theme | Status |
| --- | --- | --- | --- |
| Sprint 1 | Week 1 | Native tree traversal & direct SQLite indexing | Planned |
| Sprint 2 | Week 2 | Native tree mutations (links, tags, vault replace & YAML fields) | Planned |
| Sprint 3 | Week 3 | Native tree rendering for previews & PDF/HTML/Word export | Planned |
| Sprint 4 | Week 4 | Legacy CodeMirror removal, test cleanup & full stabilization | Planned |

---

## Sprint 1 (Week 1) — Native Tree Traversal & Direct Indexing

### Goal
Remove Markdown projection (`readSource` + Remark re-parsing) from the background indexer so SQLite FTS search, backlinks, graph edges, YAML fields, and tags are derived directly from the native block tree.

### Scope & Target Modules
- **New `src/core/nativeTree.js`:** Pure, shared traversal helpers for native v3 ProseMirror JSON documents (with fallback support for v1/v2 records):
  - Extract outgoing links and embeds (`link` marks, `image` nodes, `token` embeds, and gallery/object references) across nested containers (`columns`, `panel`, `table`, `blockquote`, lists) along with owning block IDs.
  - Extract normalized searchable text and block/line classifications (`heading`, `code`, `task`, `list`, `quote`, `link`, `tag`) so literal Markdown characters in prose are never misclassified as structure or links.
  - Extract YAML frontmatter directly from the top-level frontmatter block (`index 0`) and tags from frontmatter plus non-code prose.
- **Refactor `src/main/indexer.js`:** Index native `.md.spark` notes directly through `src/core/nativeTree.js` instead of calling `readSource()` and `parser.parse()`, keeping all `src/core/vaultSearch.js` query operators (`tag:`, `field:`, `in:`, regex, negation) compatible.
- **Consumer alignment (`src/renderer/Panels.tsx`, `src/renderer/Graph.tsx`):** Verify Outline, Backlinks, Tags, Search, and Graph reflect nested native containers accurately without relying on Markdown string offsets.

### Acceptance Criteria
- Links and embeds inside a table nested in columns or inside a panel appear in Backlinks and Graph.
- Plain prose containing literal `[[not-a-link]]`, `#not-a-heading`, or `| |` is indexed as plain text, not as links, headings, or tables.
- Version 1, version 2, and frozen version 3 fixtures (`tests/fixtures/native-v3-refs.md.spark`) index without errors.
- `npm run benchmark` matches or improves on the existing 10,000-note indexing and query latency.

### Verification
- Add unit suite `tests/native-tree.test.js`.
- Run `npm test -- tests/native-tree.test.js tests/unit/graph.test.js tests/unit/core.test.js tests/unit/native.test.js`.
- Run `npm run benchmark`, `npm run build`, `node tests/desktop/review-ui.js`, and `node tests/desktop/list-editing.js`.

---

## Sprint 2 (Week 2) — Native Tree Mutations (Links, Tags, Vault Replace & YAML Fields)

### Goal
Replace text-projection rewrites (`rewriteLinks`, `renameTagInSource`, `ReplacePanel`, and `fields` IPC) with native v3 tree mutations that save validated `nativeSnapshot` payloads directly.

### Scope & Target Modules
- **New `src/core/nativeEdit.js` (or extension of `src/core/nativeTree.js`):** Pure, immutable v3 document mutators:
  - **Link rewriter:** Rewrite wiki links, Markdown links, image paths, `token` embeds, and gallery references throughout nested containers while preserving block IDs, marks, formatting, and untouched block `original` records.
  - **YAML field updater:** Patch keys directly on block `0` (or insert a frontmatter block if absent) while preserving YAML comments, nested structures, and key types via `src/main/frontmatter.js`.
  - **Tag renamer & text replacer:** Rewrite inline tags and vault-wide find/replace matches directly on ProseMirror text nodes (respecting scope/type filters and skipping code/math/opaque plugin blocks as appropriate) without re-parsing replacement strings as Markdown.
- **Wire consumers to native snapshots:**
  - `src/renderer/FilesPanel.tsx` (`move` link updates)
  - `src/main/application.js` (`fields` IPC handler used by Vault Query)
  - `src/renderer/Panels.tsx` (tag rename)
  - `src/renderer/ReplacePanel.tsx` (vault search & replace preview and apply)
- **Tighten `src/main/files.js`:** Ensure all built-in mutation paths submit validated `nativeSnapshot` payloads for v3 notes rather than falling back to text-only `encodeDocument()`.

### Acceptance Criteria
- Moving or renaming a target note updates links inside tables nested in `columns` and inside `panel` blocks while preserving every block ID, column split, merged table cell, formatting mark, and unknown plugin block.
- Updating a YAML field from a Vault Query succeeds on notes containing `columns`, `panel`, or merged tables (eliminating `"Use the block editor to change this layout"` errors).
- Vault-wide find & replace inserting literal Markdown syntax (`| |`, `##`, `**bold**`, `[[x]]`) stores literal text and never alters document structure.
- Renaming a tag updates both YAML frontmatter and Persian/English prose without modifying code blocks or breaking RTL layout.

### Verification
- Add unit suite `tests/native-edit.test.js` and extend `tests/unit/native.test.js` and `tests/unit/store.test.js`.
- Run `npm test -- tests/native-edit.test.js tests/unit/native.test.js tests/unit/store.test.js tests/unit/blocks.test.js`.
- Run `npm run build`, `node tests/desktop/review-ui.js`, `node tests/desktop/native-ui.js`, and `node tests/desktop/ui-consistency.js`.

---

## Sprint 3 (Week 3) — Native Tree Rendering for Previews & Export (PDF, HTML, Word)

### Goal
Render note embeds, live export previews, and PDF, HTML, and Word (`.docx`) exports directly from the native v3 block tree rather than projecting through Markdown and re-parsing with Remark.

### Scope & Target Modules
- **New `src/core/nativeRender.ts` (integrated with `src/core/render.ts`):** Direct DOM renderer for native v3 nodes:
  - Render `columns` (preserving split proportions in HTML/PDF and predictable reading order in narrow layouts), `panel` / callouts (accent color, icon, title, nested blocks), native tables (including `colspan`, `rowspan`, and per-cell `align`), `underline` and `paint` marks, inline/display LaTeX, Mermaid diagrams, sized/aligned images, footnotes, bounded cycle-safe embeds, databases, and host-rendered plugin objects.
  - Sanitize raw HTML nodes with DOMPurify and render plain text nodes literally so Markdown-like prose is never misparsed during export.
- **Export pipeline integration:**
  - Update `src/core/export-document.ts` and `src/renderer/Export.tsx` to render directly from the active native document snapshot (retaining Markdown fallback for legacy/non-native sources).
  - Update `src/core/word.ts` so DOCX generation walks semantic output from the native tree, preserving merged cells, footnotes, equations, alignment, and RTL direction.
- **Portable Markdown boundary (`src/main/native.js`):** Keep `Export Markdown` and `Export vault as Markdown` clearly scoped as portability exporters only.

### Acceptance Criteria
- Exported PDF and HTML preserve `columns` layout, `panel` accents/titles, merged table cells, `underline`/`paint` styling, footnotes, and Persian/English bidirectional alignment.
- Word (`.docx`) export preserves native footnotes, headings, tables, formulas, and RTL direction without corrupting literal Markdown-like text.
- Opening export preview or exporting leaves note files untouched on disk.

### Verification
- Add unit suite `tests/native-render.test.js` and extend `tests/unit/core.test.js`.
- Run `npm test -- tests/native-render.test.js tests/unit/core.test.js tests/unit/blocks.test.js`.
- Run `npm run build`, `node tests/desktop/reader.js`, `node tests/desktop/review-ui.js`, `node tests/desktop/text-layout.js`, and `npm run smoke`.

---

## Sprint 4 (Week 4) — Legacy CodeMirror Cleanup & Full Stabilization

### Goal
Remove obsolete CodeMirror modules, unused npm dependencies, and legacy CodeMirror tests while preserving full v1/v2 `.md.spark` read compatibility, Markdown vault import/export, and passing the complete verification suite.

### Scope & Target Modules
- **Decouple shared editor utilities:**
  - Remove the unused `@codemirror/view` type import in `src/editor/media.ts` and extract the `button` DOM helper currently imported from `src/editor/popover.ts`.
  - Keep active native helpers (`codeLanguages.js`, `database.ts`, `equationText.js`, `media.ts`, `objectBlock.ts`, `tableClipboard.ts`).
- **Delete dead CodeMirror editor files in `src/editor/`:**
  - Verify zero remaining production imports and remove legacy CodeMirror files (`blockContext.ts`, `blockSelection.ts`, `codeEntry.ts`, `commands.js`, `contextMenu.ts`, `drag.ts`, `equationPair.ts`, `equations.ts`, `history.ts`, `live.ts`, `markdownEdit.ts`, `measure.ts`, `nativeDocument.ts`, `popover.ts`, `selection.js`, `selectionClip.ts`, `slash.ts`, `sourceDirection.ts`, `spelling.ts`, `table.ts`, `tableModel.js`, `visual.ts`).
- **Dependency and test cleanup:**
  - Remove `codemirror` and `@codemirror/*` packages from `package.json` and refresh `package-lock.json`.
  - Move any still-applicable pure unit tests (such as clipboard table parsing from `tests/unit/visual.test.js`) into native unit tests (`tests/unit/blocks.test.js` or `tests/table-clipboard.test.js`) and remove CodeMirror-only test harnesses.
- **Documentation updates:**
  - Update [docs/EDITOR.md](EDITOR.md), [docs/ARCHITECTURE.md](ARCHITECTURE.md), and [docs/DEVELOPMENT.md](DEVELOPMENT.md) to remove obsolete legacy references and document the native-only pipeline.

### Acceptance Criteria
- Zero `@codemirror` or `codemirror` references remain in `package.json`, `src/`, or `tests/`.
- All v1/v2 `.md.spark` upgrade tests, frozen v3 fixture tests, and Markdown vault import/export tests pass.
- The entire major-change verification suite passes cleanly on a fresh disposable profile.

### Verification (Full Suite)
- `npm run check` (TypeScript, ESLint, all unit tests)
- `npm run build` and `git diff --check`
- `npm run benchmark`
- All desktop integration suites under `tests/`: `smoke.js`, `profile.js`, `native-ui.js`, `vault-hub-ui.js`, `editor-ui.js`, `review-ui.js`, `reader.js`, `text-layout.js`, `reorder-ui.js`, `ui-consistency.js`, `code-entry.js`, `equations.js`, `interaction.js`, `list-editing.js`, `live-editing.js`, `spelling-ui.js`, and `workspace.js`.

---

## Weekly Sprint Execution Checklist (Definition of Done)

1. **Day 1 — Design & Contracts:** Confirm data structures, edge cases (RTL/LTR, Undo/Redo, Read-only, v1/v2 compatibility), and test cases before writing code.
2. **Days 2–4 — Implementation:** Implement core logic, IPC/main integration, and renderer/editor wiring in small, single-responsibility modules with English/Persian localization where user-facing.
3. **Day 5 — Automated Tests:** Add focused unit tests and desktop integration scenarios covering both happy paths and failure/conflict edge cases.
4. **Days 6–7 — Hardening & Closeout:** Verify light/dark themes and Persian/English UI, run required checks, format edited files, update [CHANGELOG.md](CHANGELOG.md) under **Unreleased**, and mark the sprint completed above.
