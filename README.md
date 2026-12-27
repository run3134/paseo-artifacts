# Artifact editor for Paseo

A [Paseo](https://paseo.sh) plugin that gives coding agents Claude-Desktop-style artifacts: the
reports, documents, and HTML pages an agent writes open in a panel beside the chat, where you can
preview them, edit them, and export them as files to share.

An artifact is a plain `.md` or `.html` file in a folder you choose for each workspace. There is no
database and no hosting: the files are the source of truth, and sharing means sending the file.
PDFs in the folder open in the same panel, read-only.

![The Artifacts panel editing a Markdown release plan](assets/screenshot-preview.png)

## Features

- **Agent integration.** Agents get two tools: `show_artifact` opens a file in the panel and leaves a
  card in the chat that reopens it, and `set_artifact_folder` records the folder you choose. Agents
  write and revise artifacts with their normal file tools.
- **Per-workspace folder.** The first time an agent wants to create an artifact in a workspace, it
  asks you where to keep them. You can also set the folder, or turn artifacts off for a workspace,
  from the panel.
- **Panel.** One row holds the folder, the artifacts you opened (as closable tabs), an Open button
  that lists every artifact in the folder, and a Preview / Source / Split switch.
- **Edit the document directly.** On desktop and web, Preview of a Markdown artifact is an editable
  page (Milkdown): click anywhere and type, tick task checkboxes, Cmd/Ctrl+click a link to open it.
  Markdown shortcuts work as you type (`# ` heading, `- ` list, `[ ] ` task, `> ` quote, three
  backticks for code, Cmd+B / Cmd+I).
- **Edits stay small.** The page editor writes back only what you changed. Untouched blocks, and
  untouched lines inside an edited table or list, keep their exact original text, so the file's diff
  shows your edit and nothing else.
- **Source editing.** Source and Split modes edit the raw file in CodeMirror, for exact formatting
  and for HTML artifacts. Edits save 500 ms after you stop typing. If the file changes on disk while
  you have unsaved edits, the panel asks you to reload or overwrite.
- **Export and share.** Export a `.md` file, or a self-contained `.html` file with styles and local
  images inlined, to an export folder (default `~/Downloads`). Copy file puts the file on the
  clipboard so you can paste it into a chat or an email. Open in browser opens the HTML version.
- **PDF viewing.** `.pdf` files in the artifact folder are listed and shown read-only in the
  browser's PDF viewer, and reload when the file changes. Export and Copy file pass the PDF on as
  it is; Open in default app opens it in your PDF app. To show a PDF from elsewhere, the agent copies
  it into the folder first. The plugin also registers a **PDF** file panel, so any `.pdf` opened
  from Files shows inline.

## Requirements

- Paseo 0.18.2 or later, with **Settings → Plugins → Enable plugins** on.
- **Agent tools** enabled in Paseo settings, so agents can call `show_artifact`.
- Editing needs Paseo Desktop or the web app. On iOS and Android the panel is read-only, except
  for task checkboxes.
- HTML artifacts are edited as source; their preview runs without scripts.
- PDFs are read-only. The Artifacts panel shows them in Paseo Desktop and the web app; the Files
  PDF panel also shows them on iOS. Android cannot show a PDF inline. PDFs over 90 MB open only in
  the default app.
- Copy file and Open in browser need the daemon to run on macOS.

## Install

### From GitHub

Paseo clones the repository on the daemon host and installs the plugin's runtime dependencies
(`marked`, Milkdown, CodeMirror) with the build step declared in `paseo-plugin.json`:

```json
"build": [["npm", "ci", "--omit=dev", "--ignore-scripts"]]
```

`npm ci` installs exactly what `package-lock.json` pins, skips development tools, and runs no
dependency install scripts.

**Before you install**, on the machine that runs the Paseo daemon (with Paseo Desktop, that is the
same computer; with `--host`, it is the remote host):

1. Install Node.js with npm, for example `brew install node`. Any npm 7 or later works; the plugin
   itself runs on Paseo's bundled Node, so the system Node is only used to install dependencies.
2. Make sure the daemon can find `npm`. Run `paseo provider diagnostic claude` and check that the
   directory of `which npm` (for example `/opt/homebrew/bin`) appears in **Daemon PATH**. If you
   installed Node with nvm, or just installed it, restart Paseo so the daemon picks up the new PATH.
3. Make sure npm can reach its registry. The daemon uses that machine's `~/.npmrc`; set a mirror
   there if the default registry is slow or blocked, for example
   `registry=https://registry.npmmirror.com`.
4. Use Paseo 0.18.2 or later for both the daemon and the app.
5. Turn on **Settings → Plugins → Enable plugins**, and turn on agent tools.

**Install:**

```bash
paseo plugin add git:run3134/paseo-artifacts
```

Or paste `git:run3134/paseo-artifacts` into **Settings → Plugins → Plugin source**. Add
`--ref <tag-or-commit>` to pin a version. For a private repository, the daemon host needs Git
access to it (an SSH key or a credential helper).

The first installation downloads a few megabytes and compiles the plugin, so it takes a while.
Then check that the plugin is `running`:

```bash
paseo plugin ls
```

**If it fails**, Paseo discards the attempt and keeps any previously installed version. Read the
error in `paseo plugin ls` and the `npm ci` output in the daemon log (`~/.paseo/daemon.log`). The
usual causes are `npm` missing from the daemon's PATH, no access to the npm registry, or a
`package-lock.json` that does not match `package.json`.

**Update** with `paseo plugin update artifacts`. Each update runs `npm ci` again, so npm is
needed for updates too. Enabling, disabling, and reloading an installed plugin do not need npm.

### From a local checkout

For development. Paseo runs the plugin from your folder and does not run the build step, so install
dependencies yourself:

```bash
git clone https://github.com/run3134/paseo-artifacts.git
cd paseo-artifacts
npm install
paseo plugin install "$(pwd)"
```

To keep a local checkout and a GitHub installation on the same daemon, give one of them another
runtime ID with `--id`, and enable only one at a time: both add the same agent tools.

## Usage

1. Ask an agent for something worth keeping: "write a Q4 competitor analysis", "summarize this
   debugging session as a doc", "make an HTML page for this data".
2. The first time in a workspace, answer the agent's question about the artifact folder.
3. The agent writes the file and opens it in the Artifacts panel. Open the panel yourself with
   **Cmd+K → Open artifacts**.
4. Edit in Source or Split, or ask the agent to revise it. The agent re-reads the file first, so
   your edits are kept.
5. Export or copy the file to share it. Change the export folder in
   **Settings → Plugins → Artifact editor**.

## How it works

| Piece | File | Role |
| --- | --- | --- |
| Agent tools and instructions | `server/agent.ts` | Added to each interactive agent through the `agent.open.before` hook, unless the workspace has artifacts off |
| Folder setting | `server/folders.ts` | Stored as the `artifacts.folder` workspace metadata key: a path, `off`, or absent |
| File access | `server/folders.ts` | Lists, reads, and writes only `.md` and `.html` files inside the folder, with a modified-time check for conflicts; lists and reads `.pdf` files as bytes (`artifacts.read-bytes`, binary RPC) and never writes them |
| Folder confinement | `server/confined.ts` | Resolves every artifact and export-image path with `realpath` and requires it inside the folder's real path; opens files with `O_NOFOLLOW`; export and temp writes never overwrite or follow a link |
| Change events | `server/events.ts` | Watches each folder and pushes `show`, `changed`, and `folder` events to clients |
| Export and share | `server/export.ts` | Markdown to HTML with `marked`, image inlining, clipboard and browser through `osascript` and `open` |
| Panel | `client/artifacts-panel.tsx` | Tabs, picker, preview, editor, toolbar |
| Document state | `client/use-artifact-doc.ts` | Load, autosave, conflict detection |
| Editors | `client/web.ts` | CodeMirror for Source, Milkdown for the editable Preview; the only module that touches browser APIs |
| Milkdown entry | `client/milkdown.ts` | Milkdown is ESM-only, so `web.ts` requires this shim lazily on the web |
| Minimal rewrites | `client/markdown-merge.ts` | Aligns the editor's Markdown with the original by block and by line, keeps untouched text, and falls back to the editor's output unless both mean the same |
| Chat card | `client/artifact-card.tsx` | Timeline row left by `show_artifact` |
| PDF views | `client/pdf.tsx` | PDF artifacts as a blob URL in `DocumentFrame`, and the Files PDF panel through `useFileUrl` |

## Development

```bash
npm install
npm run typecheck
paseo plugin install /absolute/path/to/paseo-artifacts   # once
paseo plugin reload artifacts                            # after each change
paseo plugin logs artifacts
```

Agents that are already open pick up hook changes before their next prompt. If the panel shows old
code after a reload, close and reopen its tab.

When you change dependencies, commit the updated `package-lock.json` with `package.json`. GitHub
installations run `npm ci`, which fails when the two disagree.

## Future work

### Editable Preview follow-ups

The editable Preview shipped with these known limits:

- **Hand-formatted lists.** Line-level preservation needs the original list and Milkdown's version
  of it to have the same number of lines. Lists that mix `*` and `-` markers or use unusual
  indentation are rewritten in full when you edit one of their items. Content is always kept; only
  formatting changes.
- **Formatting Milkdown cannot express** (front matter, raw HTML blocks, reference-style links)
  survives as long as you do not edit that block.
- **No toolbar or slash menu yet.** Formatting comes from Markdown shortcuts and keyboard commands.
  Milkdown's tooltip and slash plugins could add them.
- **Bundle size and load time.** Milkdown and CodeMirror add about 2.4 MB of unminified code, and
  the plugin takes several seconds longer to load after a reload.
- **Desktop and web only.** Mobile stays read-only.

### Ask the agent about a selection

Select text in the editor, press "Ask agent", and send the quote with your request to the agent's
composer through the client `composers` API, similar to selection edits in Claude Desktop.

## License

MIT. See [LICENSE](LICENSE).
