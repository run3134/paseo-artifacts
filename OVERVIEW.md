Artifacts shows the documents your agents write in a panel beside the chat, where you can preview, edit, and export them as files.

An artifact is a plain Markdown or HTML file in a folder you choose for each workspace. Agents write it with their normal file tools and call `show_artifact`, which opens the Artifacts panel and leaves a card in the chat that reopens it.

On desktop and web you can edit a Markdown artifact directly in its formatted Preview, or edit the raw source in Source and Split views. Edits save to the file automatically and change only the text you edited, so the rest of the file keeps the agent's formatting. A change on disk while you have unsaved edits asks you to reload or overwrite.

## Setup

The first time an agent in a workspace wants to create an artifact, it asks you which folder to use and records your answer. You can also set the folder, or turn artifacts off for a workspace, from the panel. Agent tools must be enabled in Paseo settings.

## Exporting and sharing

- Export writes a `.md` file, or a self-contained `.html` file with styles and local images inlined, to an export folder (default `~/Downloads`, changeable in the plugin settings). Existing files are never overwritten.
- Copy file puts the exported file on the clipboard so you can paste it into a chat or an email. Open in browser opens the HTML version. Both need the daemon to run on macOS.
- Copy text copies the source text.

## Limits

- Editing needs Paseo Desktop or the web app. On iOS and Android the panel is read-only.
- The HTML preview runs without scripts. Use Open in browser for interactive pages.
- The plugin reads and writes only `.md` and `.html` files inside each workspace's artifact folder. It sends nothing over the network.
