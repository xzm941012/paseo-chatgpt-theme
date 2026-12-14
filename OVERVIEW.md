# ChatGPT-style themes and sidebar

Choose a light or charcoal theme and a conversation sidebar for Paseo. Group chats by project, switch to recent activity, or search by title, directory or model. With multiple hosts connected, select one host or show all of them. The filter also applies to pinned conversations.

In Settings → Appearance select ChatGPT 浅色 (light) or ChatGPT 深色 (dark). In Settings → Sidebar → Sidebar view select ChatGPT. These choices are independent. The main sidebar supports English and Chinese. The long-press actions and plugin settings use Chinese.

Requires Paseo 0.19.2 or later and npm on the host for installation. No additional account or token is required. This community plugin is independent of OpenAI.

The sidebar reads project, workspace and conversation metadata from connected Paseo hosts. Layout choices stay on the device. Pins are written to conversation metadata. Long-press a chat to rename, pin or archive it. Archiving may also archive the underlying Codex session. The plugin does not send prompts or telemetry to external services.

For conversation renames, read status and label lookup, the server reads the local Paseo PID file and connects to its loopback endpoint. These actions require the plugin instance serving the sidebar to match the target host. Filtering does not move a session or change its execution host.
