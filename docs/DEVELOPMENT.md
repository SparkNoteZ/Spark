# Development rules and component map

Use English for code, comments and documentation. Choose full descriptive names, explicit branches, small named functions and one responsibility per module. Avoid nested ternaries, compressed one-line logic, unnecessary abstractions and unexplained constants. Document module contracts and the reasons for non-obvious behavior.

Keep UI and UX changes consistent with the application's existing appearance and interaction patterns. When adding or modifying features, match the visual styling and final user experience of previous versions rather than introducing a new design approach.

## Ownership and flow

- src/main owns Electron lifecycle, native dialogs, validated filesystem operations, local history, profile replication and updates. Only this process and its workers may access Node. Keep backend JavaScript directly executable.
- src/main/indexer.js owns SQLite FTS and link indexing off the UI thread. Its data is disposable. File content is authoritative.
- src/preload provides fixed IPC methods. Never expose raw IPC or arbitrary paths. Reject path traversal and symlinks.
- src/renderer owns React workspace panels, settings and localized controls. One document state per open path. Check revisions before saving. Keep all app metadata outside vaults.
- src/editor/blocks owns ProseMirror transactions, node views, the toolbar and block controls. Never serialize the whole document from rendered HTML.
- src/core owns shared parsing, link resolution, direction and export. Sanitize untrusted markup before display. Keep read-only rendering free of writes.
- packages/plugin-sdk documents the isolated extension protocol. Never execute vault content as a plugin.
- tests owns regression fixtures and application smoke checks. Use disposable profiles only.

The file service transfers local version folders on note and directory moves. The renderer compares link destinations in the pre-move and post-move indexes for both incoming and outgoing links. The indexer and field editor share the frontmatter boundary parser in `src/main/frontmatter.js`.

The workspace owns the final save lock during close and vault changes. Release a closed tab’s buffer only after saving and checking that its panel is still closed. Search responses include a truncation flag that the sidebar displays separately from pending and empty results.

## Recording changes

Record every feature, behavior change and bug fix in the [changelog](CHANGELOG.md) under **Unreleased**. Describe what changed, the affected component and the tests added or adjusted. State which checks ran and flag any relevant checks that could not run. Group entries under the corresponding version when it is released.

Update this guide only when development rules, component responsibilities or testing instructions change. Pull requests that touch `src/`, `packages/` or `plugins/` must include `docs/CHANGELOG.md`.

## Testing by component

For a focused change, add or adjust a regression test and run only the affected component's tests and any directly affected integrations. Keep each component's tests independently runnable. When iterating, rerun the checks affected by the latest edit. Documentation-only changes need link and content checks.

Use `npm test -- tests/unit/graph.test.js` to run one unit suite. Substitute any unit file below or pass several paths together. For a desktop test, run `npm run build` after application changes, then run the selected script with Node in a graphical session. Reuse the build until application code changes.

| Component | Unit tests under `tests/unit/` | Desktop or integration checks |
| --- | --- | --- |
| Graph | `graph.test.js` | `node tests/desktop/list-editing.js` |
| Markdown, links and direction | `core.test.js`, `review.test.js` | `node tests/desktop/reader.js`, `node tests/desktop/text-layout.js` |
| Visual editing, lists and tables | `visual.test.js` | `node tests/desktop/editor-ui.js`, `node tests/desktop/list-editing.js` |
| Spelling | | `node tests/desktop/spelling-ui.js` (requires the English and Persian Electron dictionaries, optionally seeded from `SPARK_TEST_DICTIONARIES`) |
| Equations | `equation-text.test.js` | `node tests/desktop/equations.js` |
| Code blocks | `code-languages.test.js` | `node tests/desktop/code-entry.js` |
| Saving, files and recovery | `store.test.js`, `review.test.js` | `node tests/desktop/review-ui.js` |
| Study and workspace | `cards.test.js` | `node tests/desktop/workspace.js`, `node tests/desktop/interaction.js` |
| Profiles and preferences | | `node tests/desktop/profile.js` |
| Indexing | | `npm run benchmark` |
| Startup, plugins and export | | `npm run smoke` |

Check formatting and lint on edited source and test files. Run type checks when TypeScript contracts are affected. Reserve the full local suite for major changes such as broad refactors, shared data format changes or changes spanning several components. For those changes, run `npm run check`, `npm run build`, the desktop suites and the indexing benchmark. CI retains its automated integration checks.

Use disposable profiles and temporary vaults. Never publish releases or user data as part of a test. Do not edit generated `dist` or `release` files directly.

## Native documents

The native editor uses `src/core/blockSchema.js` and `src/core/blockSession.js` for typed nodes, Markdown import and version 3 snapshots. The document codec supports reading version 1 and 2 notes. `src/core/richText.js` projects nodes for existing workspace services. `src/main/native.js` handles vault conversion and portable export. `src/editor/objectBlock.ts` renders host controls for plugins and legacy layout data.

Run `npm test -- tests/unit/blocks.test.js tests/unit/native.test.js` and the native desktop checks in `tests/desktop/` (`smoke.js`, `profile.js`, `native-ui.js`, `editor-ui.js`, `review-ui.js`, `reader.js`, `text-layout.js`, `reorder-ui.js`, `ui-consistency.js`, `code-entry.js`, `equations.js`, `interaction.js`, `list-editing.js`, `live-editing.js`, `spelling-ui.js`, and `workspace.js`). Set `SPARK_BINARY` to an unpacked executable to verify a build.

## Offline PDF runtime

The renderer paginates the export and sends a structured layout to the main process. Only the main process writes the fixed XeLaTeX template, compiles in a temporary directory and invokes xdvipdfmx. Keep note text literal and never accept raw TeX or paths from the renderer. The app installer includes its own TeX distribution and fonts.

For PDF math, the renderer projects MathJax output to a restricted MathML tree. Both processes use `src/core/print-math.js` to validate supported structures. The main process reconstructs math from the tree. Unsupported expressions keep their rendered graphics. Run `npm test -- tests/unit/priorities.test.js tests/unit/equation-text.test.js`, verify the staged TeX engine and run the export smoke test after changes.

For [CircuitikZ diagrams](CIRCUITIKZ.md), preserve the original display math source. Parse paths in `src/core/circuit.js` and revalidate the structured fields in the main process before emitting TeX. Editor previews use a cropped rendering of a single circuit. PDF export typesets the paths directly. Run `npm test -- tests/unit/circuit.test.js` and `node tests/desktop/circuits.js` with the staged runtime. Repeat the desktop test with `SPARK_BINARY` pointing to the packaged executable.

Build on the target OS. Install a dedicated, relocatable TinyTeX distribution on the build machine, with its bin directory first on PATH. Install the required packages and stage a local copy before packaging.

```sh
tlmgr install xetex pgf circuitikz lm lm-math amsmath unicode-math booktabs xepersian bidi fontspec geometry xcolor tools graphics zref auxhook letltxmacro infwarerr ltxcmds pdftexcmds kvoptions etoolbox
npm run tex:prepare
```

The preparation script copies the TinyTeX root reported by kpsewhich to the ignored vendor/texlive directory if absent. You can instead extract a prepared per-platform TinyTeX tree there. Use a clean staging tree when changing platforms or updating dependencies. Keep the TeX Live notices and package metadata in that distribution. The beforePack hook verifies a bilingual export with the staged executables. Development mode can use an installed TeX Live when there is no staged runtime. Packaged builds always use their bundled runtime.

Use SPARK_BINARY with the unpacked application to test the packaged exporter. Run tests/desktop/smoke.js for PDF preview magnification and PDF, HTML and Word exports, tests/desktop/review-ui.js for timeline comparisons, tests/desktop/reader.js for note zoom and tests/desktop/ui-consistency.js for database controls. Only use disposable vaults.

## Linux installer checks

On x86_64 Linux, prepare the offline PDF runtime, then run `npm run package` once. Run `bash scripts/deb.sh` and `bash scripts/rpm.sh` against that same unpacked build. Run `bash tests/packaging/linux-packages.sh` to validate metadata, desktop integration and both extracted payloads without installing them. These checks require dpkg-deb, rpmbuild, rpm, rpm2cpio, cpio, desktop-file-utils and zstd. Run the AppImage smoke test with a disposable profile as in CI.
