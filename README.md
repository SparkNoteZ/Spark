# Spark

Spark is an offline local notebook workspace for Linux, Windows, and macOS (Apple Silicon). Notes use native version 3 block documents. Markdown vaults can be imported directly into a Spark folder while leaving the original folder untouched. The Electron main process runs JavaScript directly, the React interface is built with Vite, and Spark works offline with no server.

## Run

Download the release package for your platform from [Spark releases](https://github.com/SparkNoteZ/Spark/releases):

- **Linux (x64):** Install the `.deb` or `.rpm` for your distribution, or launch the `.AppImage` package. If FUSE is unavailable, run it with `--appimage-extract-and-run`. Keep the Chromium sandbox enabled.
- **Windows (x64):** Run the NSIS installer (`Spark-<version>-win-x64-setup.exe`).
- **macOS (Apple Silicon / M-series):** Open the `arm64` `.dmg` or `.zip` package.

For development use Node 24, npm, a graphical session and the standard Electron desktop libraries.

```sh
npm ci
npm run setup
npm start
```

Open an existing folder or create one in the folder picker. Use Ctrl+N to create a note, Ctrl+K to search commands and Ctrl+S to flush pending changes. Drag note tabs to split the workspace inside the main window. Click a selected sidebar icon again to close its panel. Drag the inner edge to resize it, or double-click the edge to reset its width. Files, graph, settings and inspectors stay in fixed positions. Move a note by dragging it to a folder in Files or by using its file menu. Ctrl+Shift+F opens vault search, and Ctrl+Shift+H previews replacements before applying them. Deleted files go to the desktop trash. Use History to revisit saved versions.

## Editing

Live edits a structured block tree with ProseMirror. Use the book and lock buttons to switch between Live and Read-only. Type / on an empty line to insert blocks. Click the six-dot handle to add, duplicate, move or delete a block. Drag the handle to reorder. Use Ctrl or Cmd with a click in Live to follow links.

Use Ctrl+K and **Import Markdown**, **Export Markdown** or **Export vault as Markdown** to move documents between builds. The vault command writes notes and attachments to a new folder. Markdown flattens columns in reading order and cannot preserve all interactive controls, merged cells or styling. Keep the original Spark vault for editable layouts.

Prepare [the offline PDF runtime](docs/DEVELOPMENT.md#offline-pdf-runtime) before packaging. Build local installers with `npm run package` (Linux x64 AppImage), `npm run package:deb` (Linux x64 DEB), `npm run package:rpm` (Linux x64 RPM), `npm run package:win` (Windows x64 NSIS), or `npm run package:mac` (macOS Apple Silicon `arm64` DMG and ZIP). Opening an existing Spark v1/v2 vault and editing it upgrades edited notes to version 3; keep backups when migrating legacy vaults.

Hold Ctrl and scroll over a note to zoom the content. Click the percentage to reset it. Open History to compare a save with its previous version or the current note. Older archives only include the version that was about to be overwritten.

Installed builds include XeLaTeX and XePersian for offline PDF output. Use the export panel beside a note for a live PDF or HTML preview. In the export toolbar, select Magnifier to inspect the PDF at twice the current zoom. Press Escape to turn it off. Page margins are in millimeters, sizes are pixels and zero size or line height uses the theme default. Select Word for direct DOCX export. Ctrl+G opens the graph. Enable Local and adjust its depth to see the neighborhood of the active note. Branches are colored by top-level folder. Enable attachments, web destinations and unresolved links in graph settings as needed. Highlight nodes by name, vault path or #tag. Click a folder to collapse it, drag a node to place it, or use the sliders button to configure labels, edges, colors and layout.

## Sync

Let a folder sync application such as Syncthing replicate the content folder. Optionally select a second, separate synced folder in Settings for preferences. Copy the first device's vault ID to Link shared ID on the other devices. The shared profile contains settings, bookmarks, plugin names and plugin settings. Review and install plugin code locally on each device. Layouts, history, local paths and SQLite files stay local. Keep independent backups. Conflict detection compares local disk content at save time. A sync provider may also create separate conflict files.

## Verification and release

- `npm run check` runs TypeScript, lint and unit tests.
- `npm run benchmark` builds and searches a temporary 10,000-note index.
- `npm run build` followed by `npm run smoke` exercises Electron in a disposable profile.
- `.github/workflows/ci.yml` runs verification and desktop tests on pull requests and pushes to `main`. `.github/workflows/release.yml` runs only on version tags matching `package.json` (`v<version>`), executes the CI workflow first, builds release packages for Linux (x64 AppImage, DEB and RPM), Windows (x64 NSIS), and macOS (Apple Silicon `arm64` DMG and ZIP), and publishes them to a GitHub Release. Packaged builds use the SparkNoteZ/Spark release feed. Linux AppImage, Windows NSIS and signed macOS installations support the built-in updater. DEB and RPM updates use the system package manager. Private releases require a read-only GitHub token with access to the repository in the running app’s GH_TOKEN or GITHUB_TOKEN environment variable. Never put a token in the app package.

Read [development rules](docs/DEVELOPMENT.md), [changelog](docs/CHANGELOG.md), [architecture](docs/ARCHITECTURE.md), [editor](docs/EDITOR.md), [Markdown](docs/MARKDOWN.md) and [plugins](docs/PLUGINS.md).

### Workspace controls in 1.0.5

In Live mode drag over text within a block to select words. Extend the drag across blocks to select whole blocks. Ctrl+Z reverses the latest edit and Ctrl+Shift+Z redoes it. A run of Backspace presses is separate from the preceding typing. Drag tabs within the workspace or use Split right with at least two tabs in the same group. Right-click a tab for split and close actions. Right-click a file, folder or table cell for its action list.

The toolbar follows the active note across tabs and splits. Type / at the start of a line or after whitespace. Search and press Enter, or use /table 3x4, /code python, /heading 2 or /callout warning Title. Escape cancels. Type // to insert a literal slash. Drag the dotted handle or focus it and use Alt+Up or Alt+Down. Appearance lets you turn off motion and cursor smoothing independently.

The graph displays a settled layout. Drag to reposition a node and use Fit to reframe it. Manual positions last while the graph is open. Use the graph search to highlight nodes in the current view.

Settings can be searched in the interface language. Ctrl+Shift+D opens the daily note and Ctrl+Shift+C captures a line while Spark has focus. Templates accept {{date}}, {{time}} and {{title}}. Tag a note #flashcards and write question::answer, two-way pairs with three colons or cloze prompts with ==hidden text==. Review progress and note comments stay on this device. Comments are keyed by file path and appear at the end of PDF exports only when enabled.


### Reading PDFs

Open a PDF in Files or follow a link such as [[Paper.pdf#page=2]]. Use Ctrl+F to search, Enter or Shift+Enter to move between results and Ctrl+wheel to zoom. Click the percentage to fit the width. The tools support selection (V), panning (P), highlighting (H), sticky notes (N) and rectangular areas (A). Use the annotation sidebar to add comments, change colors, copy links and quotations, or copy a selected region as an image. Annotations and the last page are local to this device and keyed by vault and PDF path. Moving or renaming the PDF changes that key. The original PDF is unchanged.

## Project layout

- `src/` contains the Electron process, renderer, editor, and shared logic.
- `packages/` contains the plugin SDK and `plugins/` contains plugin examples.
- `tests/` groups unit, desktop, packaging, and benchmark checks separately from shared fixtures.
- `docs/` contains the architecture, editor guide, and development commands.

## License

Spark is licensed under the [Apache License 2.0](LICENSE). Third-party materials and their licenses are listed in [NOTICE](NOTICE).
