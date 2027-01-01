# Architecture

The main process owns the selected vault and a local registry under Electron userData. The renderer loads from the standard secure spark origin. The renderer cannot open child windows. The application protocol serves only the application page, bundled assets and PDF font resources. The preload bridge maps named operations to one validated IPC handler. Mutations enter a serial queue. The renderer has no Node integration. A separate hidden print window accepts static content under a restrictive policy.

## Data flow

1. A native folder picker returns a canonical path. Local registry entries associate paths with UUIDs. The main process rejects overlap with the profile or app state.
2. A worker watches the root, skips symbolic links, indexes the text projection of native documents using a SQLite trigram FTS table and records folder and link relationships. The first crawl uses one transaction. File events update the affected entries and a debounced snapshot refreshes subscribers. A cache can be rebuilt by reopening the vault.
3. React panels subscribe to one shell store. The document map holds native block trees, their Markdown projection, revision hashes and pending saves. A ProseMirror session retains selection and history for each open note. The file service verifies document identity, projection and disk revision before saving a native snapshot. A 500 ms debounce batches typing. Saving compares the last disk hash, records a history copy outside the vault, writes a temporary sibling and renames it. This is optimistic conflict detection, not a distributed lock.
4. Dirty documents show resolution actions if the disk revision changes. Clean documents reload. Flush before switching vaults, closing or installing an update. Local layout is serialized by Dockview.
5. The shared preferences file is watched separately. Bookmarks use the shared vault identifier. Preferences use last-writer-wins per save, with no server or account. Concurrent edits to the preferences file should be resolved through the sync provider.

## Release boundaries

The workflow and local packages target the `SparkNoteZ/Spark` GitHub Releases feed, producing Linux AppImage (`latest-linux.yml`), Windows NSIS (`latest.yml`) and macOS Apple Silicon (`latest-mac.yml`) release artifacts. Never embed a personal token in the package; private releases use runtime `GH_TOKEN` or `GITHUB_TOKEN` credentials. Make a release only after testing a version bump against a controlled repository. The local benchmark measures indexing and query latency, not GPU rendering speed.
