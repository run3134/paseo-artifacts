Artifact editor shows the documents your agents write in a panel beside the chat, where you can preview, edit, and export them as files.

An artifact is a plain Markdown or HTML file in a folder you choose for each workspace. Agents write it with their normal file tools and call `show_artifact`, which opens the Artifacts panel and leaves a card in the chat that reopens it. The panel keeps the artifacts you opened as tabs, and its Open button lists every artifact in the folder.

PDF files in the folder open in the same panel, read-only. An agent can show you a PDF it generated, or copy one into the folder and show it. The plugin also registers a PDF viewer for Files, so any `.pdf` you open from Files shows inline instead of as a binary file.

On desktop and web you can edit a Markdown artifact directly in its formatted Preview: type anywhere, tick task checkboxes, and use Markdown shortcuts. Source and Split views edit the raw file. Edits save automatically and change only the text you edited, so the rest of the file keeps the agent's formatting. If the file changes on disk while you have unsaved edits, the panel asks you to reload or overwrite.

## Setup

- Paseo 0.18.2 or later, with agent tools enabled in Paseo settings.
- Installation runs `npm ci` on the daemon host to add the locked dependencies (Milkdown, CodeMirror, and marked), so that host needs Node.js with npm on the daemon's PATH.
- The first time an agent in a workspace wants to create an artifact, it asks you which folder to use and records your answer. You can also set the folder, or turn artifacts off for a workspace, from the panel.

## Exporting and sharing

- Export writes a `.md` file, or a self-contained `.html` file with styles and local images inlined, to an export folder (default `~/Downloads`, changeable in the plugin settings). Existing files are never overwritten.
- Copy file puts the file on the clipboard so you can paste it into a chat or an email. Open in browser opens the HTML version.
- Copy text copies the source text.
- A PDF artifact is exported or copied as it is, and Open in default app opens it in your PDF app.

## Data and permissions

- Agents in workspaces with artifacts on, or not yet configured, receive extra instructions and two tools: `show_artifact` and `set_artifact_folder`. The instructions include the artifact folder path, and tool results contain the artifact's title and path. Like the rest of the conversation, these reach the agent's provider. Artifact contents reach the provider only when the agent reads or writes them with its own file tools.
- The folder choice is stored as metadata on the workspace.
- The plugin reads and writes only `.md` and `.html` files, and only reads `.pdf` files, inside each workspace's artifact folder, writes exports to the export folder, and writes temporary copies for Copy file and Open in browser to the system temporary folder.
- Paths are checked after resolving symbolic links, so a link inside the artifact folder cannot lead to a file outside it. Exported and copied HTML embeds only images that are inside the artifact folder; references to anything else are left as links and those files are never read. Exports never overwrite an existing file or write through a link.
- On macOS it runs `open` to reveal exports and open pages in the browser, and `osascript` to put a file on the clipboard. Both need the daemon to run on macOS.
- The PDF viewer for Files reads the file through Paseo's own file access, not through the plugin.
- The plugin makes no network requests.

## Limits

- Editing needs Paseo Desktop or the web app. On iOS and Android the panel is read-only, except for task checkboxes.
- PDFs are read-only. In the Artifacts panel they show in Paseo Desktop and the web app. Opened from Files, they also show on iOS; Android cannot show a PDF inline. PDFs larger than 90 MB open only in the default app.
- HTML artifacts are edited as source. Their preview runs without scripts; use Open in browser for interactive pages.
- Editing an item in a hand-formatted list, such as one that mixes `*` and `-` markers, rewrites that list in a consistent format. The content is kept.
