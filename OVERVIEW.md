# ChatGPT-style themes and sidebar

Choose a light or charcoal theme in Settings → Appearance and select ChatGPT in Settings → Sidebar → Sidebar view. You can use either feature independently. Search projects and chats, filter by host, and pin individual conversations. The main sidebar labels support English and Chinese. Actions, settings and handoff prompts use Chinese.

## Local Codex sessions

Install only on a personal host with trusted clients. Approving this plugin gives connected clients access to local Codex session titles, project paths and visible messages, including conversations you have never imported into Paseo. Clients can also request process handoff. Keep the daemon on loopback. The handoff confirmation is shown on the requesting client.

On Windows, tap a conversation to import it once or reopen its existing agent. An idle agent refreshes when its visible history is behind. Long-press to preview unimported chats. For imported chats, open the action menu. A desktop-owned conversation opens read-only. Scroll up for earlier messages.

**Force takeover (强制接管) ends the Codex app-server process holding the write lock.** This disconnects every thread it holds and may interrupt tasks or lose unsaved work. Check the affected count before confirming, or cancel and wait for the desktop to release it. Returning a chat to Codex (交回 Codex) can end an idle, unshared Paseo worker. Archiving a chat can archive its underlying Codex thread.

## Task progress

For GPT-6.3 Astra, choose Persistent in the native Thinking row when available. Working shows elapsed time and Sleeping counts down a wait. Returning to the app uses the last timer until the host responds. The plugin never changes the model or starts a task on its own.

## Requirements and access

Use Paseo 0.21.2 or later with npm and Node.js 24 on the host. The local integration was tested with Codex CLI 0.177.3 on Windows. Lock checks require Python 3 in a per-user Python 3.12, 3.13 or Miniconda installation. Without a verified lock owner, takeover is unavailable. Changes to Codex's local database format can affect discovery.

The host reads local Codex and Paseo SQLite indexes, agent metadata, session logs and writer locks. It reads the local daemon PID file to contact Paseo on loopback. The Windows helper checks process ownership and lock holders. Layout preferences stay on the device. Chat actions can change Paseo metadata and history. No additional model account or external telemetry service is used. This is an independent community plugin.

## Android media preview

Copy a local file path. In the right sidebar tap **+ → 媒体预览 → 粘贴并打开** or enter the path manually. Tap the download icon to save. The clipboard is read only on request. Playback requires a supported Android WebView codec. The plugin uses Expo modules bundled in Paseo and may need updates when they change.

Connected clients can read files with supported image or video extensions by absolute path, including outside the workspace. The host checks extensions, not file contents. Data travels over the Paseo connection. Android temporarily caches the file. Preview loads the whole file up to 64 MiB. Larger files up to 1 GiB are download-only.
