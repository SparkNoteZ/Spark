# Spark editor

## Native version 3

The editor uses a ProseMirror document as its editing state. Every top-level block has a stable ID. The state supports structured text, marks, tables, lists, nested panels and columns, and host-rendered object nodes. The main process accepts a snapshot after checking its text projection and disk revision. Local history stores whole native files and continues to read earlier Markdown snapshots.

Use Live to edit and Read-only to follow links with a single click. Ctrl or Cmd plus click follows links while editing. Type / on an empty line to choose a block. Table inserts a three-by-three table. Use the toolbar to add rows or columns, merge, split or delete cells and edit formatting. A pipe on one line and a dash on the next remain ordinary text. Each new column and panel can contain further blocks. Older column objects retain their original controls.

Choose **Convert vault to Spark** to import a Markdown folder into a separate location. **Export vault as Markdown** flushes changes, writes a new directory and refuses filename collisions. It preserves relative paths and copies regular attachments. Column layouts become sequential content, panel content becomes quoted text, and portable Markdown cannot fully represent interactive controls. Keep native copies. Legacy vaults with separate application profiles require the original profile for local-only metadata.

The original formatting of unchanged imported blocks is retained. Editing a block can normalize its exported Markdown. Indexing, link processing, print export, rich previews and some workspace operations still use Markdown. Text-only rewrites that would flatten protected layouts are rejected. Source mode belongs to the older editor.

## Legacy editor reference

The following notes describe the earlier CodeMirror implementation preserved on the dual-format backup branch.

Undo groups successive typing separately from deletion and toolbar actions. The mode compartment swaps extensions without replacing history. Live prose uses the same CodeMirror lines and Markdown positions throughout editing. `visual.ts` uses decorations at parsed offsets to hide markup, preserve typography and set per-line direction. Rich blocks render sanitized widgets over explicit source ranges. Use Edit Markdown on a rich block to reveal its original source in Live. Capture the mode when comparing widgets so Read-only cannot reuse Live task controls.

Add new block templates in the slash menu and teach the shared renderer and exporters how to consume their source. Keep offsets in UTF-16 code units. Use scoped transactions for marks and directives. Never derive new Markdown from a rendered DOM tree. Widget callbacks must reject stale source ranges. Keep nested embeds bounded and guard against cycles.

Export captures the active in-memory note and theme once per export action. PDF and HTML use the same measured page layout and place footnotes in the page that contains their references. The live preview displays pages from the printable PDF. The optional PDF comments appendix follows the shared document pages. Word uses native page-bottom footnotes and its own pagination. Measure math SVG at the export size, split at safe operators and cap width. The Word writer walks semantic elements and converts MathML to Office Math.

## Contextual editing

Equation and footnote composers open at the current caret or rendered block. Enter saves, Shift+Enter inserts a line and Escape cancels. Formula preview uses the same SVG renderer as the note. Choose an image from the toolbar, hover it to edit the caption or alignment, drag the side handle to resize, and click to inspect the full image.

Choose a table size from the 8 by 8 picker. The first row contains headers. Click a cell to edit its displayed text and use Tab or Enter to advance. Paste tabs and newlines to populate a rectangle. Right-click a cell or use the column menu for structure, alignment and sorting. Drag a header grip to reorder columns. Use the plus strips for additional rows and columns. Click a formatted run in a mixed cell to edit its label. A normal click on a link edits its label. Ctrl or Cmd plus click follows the link. A single cell edit patches its parsed source range when available, preserving neighboring spacing and delimiters.

Click one cell and Shift-click the opposite corner to select a range. Copy or paste a tab-separated rectangle, press Delete to clear its contents, or Escape to deselect.

Paste a clipboard image into a focused cell to append it to the cell's contents. With a range selected, the image goes into the first row and first column of that range. Spark saves the image in the configured attachment location and stores a Markdown image reference in the table.

## Shared tools and visual selection

The workspace owns one toolbar. It resolves the active view from the editor registry. The slash menu accepts keyboard navigation, localized names, aliases and optional arguments. Its query lives outside the source document. Double slash types a literal slash. Never discard an inline object's source when projecting clipboard text.

Record paired opening and closing offsets for new formatting types in `visual.ts`. `markdownEdit.ts` resolves deletion at hidden boundaries and applies formatting repairs in the same source transaction as the input. A selection crossing a mark may need to reopen or close that mark so the surviving text retains formatting. Text selections retain the original CodeMirror range. Use the marquee or Select block for a whole-block selection. The drag handle supports pointer cancellation and Alt plus Up or Down. Keep transient transforms independent of stored Markdown and respect motion preferences.

## Editing LaTeX

In Live use Ctrl+M (Cmd+M on macOS) for inline math and Ctrl+Shift+M for a display equation. You can also use the toolbar or type /inline or /latex in the slash menu. Select a single line of TeX before opening a tool to start with that text. Click an existing formula to change it, press Enter to apply or Escape to cancel. Shift+Enter adds a line in display math.

In Live, type one dollar sign to start a pair, with the caret between the two signs. Type TeX directly in the line, then press Tab, Enter or a closing dollar to return to the sentence. Press Escape to dismiss a pair while it is still empty. To leave a literal dollar, type a second dollar before adding TeX or escape the first dollar with a backslash.

Inline formula fields turn pasted line breaks into spaces to protect the following paragraphs. Use the display editor to keep separate lines. Pasting a single wrapped expression removes its outer delimiters. Multiple expressions keep their original markers.

## Code entry

With automatic pairing enabled, type one backtick around inline code or press it with text selected. Type three backticks or three tildes on a blank Live line to choose a language. Search by name, alias or architecture. Use the arrow keys to select, then Enter or Tab to start typing. An empty query defaults to plain text. Click the language above a block to change it. The slash menu accepts /code or /code python. Turn off automatic pairing in editor settings to write delimiters manually.

Select a single-line expression in Live and press $ once to render the selection as inline math without a composer. Typing continues after the expression. Undo restores the original text.

## Native vaults and object blocks

A newly selected empty folder starts as a native vault. Open a legacy vault and use **Convert vault to Spark** on the start page or in the command palette. Select a destination parent. Spark creates a new folder, keeps the source available, and copies the selected vault's available history, layout, bookmarks, comments, drafts, review progress, PDF state and tree or graph folds from the current installation. External device profiles are separate inputs. Keep the original vault and application profile when moving devices. Relative paths remain stable. Conversion checks link destinations and reports missing or ambiguous links.

The physical file for the logical path `Projects/Plan.md` is `Projects/Plan.md.spark` in a converted vault. Use **Import Markdown** for a single file and **Export Markdown** for the current note in the command palette. Source exposes the reversible Markdown projection used by CodeMirror. Native-only objects appear as `spark-object` fences. Portable export flattens columns in reading order and emits text or image references for supported objects. Keep the native files for an editable copy of the layout.

Live slash commands include **Columns**, **Gallery** and **Panel**. Edit text in place and leave the field to commit. Use the controls above the block for width, alignment, column split or accent. An empty column can become a gallery. The image picker lists raster images in the vault.

### Native editing and compatibility

In Live, click the six-dot handle beside a native block to add a paragraph below, duplicate, move or delete the block. Drag the same handle to reorder. Undo and Redo restore the block IDs. At the end of ordinary text or a heading, Enter starts a separate paragraph. Pipe-delimited input keeps its single-line continuation so a table shortcut can span two lines. For example, typing `| |` followed by Enter and `|-` creates a table whose exact two lines remain available in Source. Escaping the pipes preserves literal text.

Version 2 saves nested content for paragraphs, headings, lists and tables. Children include formatted runs and links. Separators preserve the spelling of imported Markdown. Custom layouts and plugin controls store their own data. Opaque input and directives can retain their original source. Opening a version 1 file leaves it untouched. Editing and saving it upgrades it to version 2. Older builds that only understand version 1 cannot open upgraded notes. Keep a backup or export Markdown before reverting to an older build.

CodeMirror handles composition, text selection, shortcuts and undo grouping in both vault formats. In native documents a state field maintains a block model alongside that text. Local edits can update individual runs and object controls directly. Changes across blocks and syntax changes can still use the Markdown parser to reconcile the model. Source, indexing, history snapshots and Markdown export consume the text projection.
