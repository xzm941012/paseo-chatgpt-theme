# ChatGPT-style themes and sidebar for Paseo

[Features and permissions](OVERVIEW.md) · [中文说明](OVERVIEW.zh-CN.md)

## Version 0.6.3

On Android, open **Explorer → + → 媒体预览** to preview and save images and videos. Connected clients can request local media files outside the project by absolute path. See [media access](OVERVIEW.md#android-media-preview).

The sidebar now includes local Codex projects and chats, read-only previews, on-demand import and confirmed session handoff. Persistent tasks show an animated timer that resumes locally while Paseo catches up on messages.

**Review the permissions before upgrading.** Connected clients can read local Codex history and request termination of a lock-holding Codex process. A shared process can hold multiple chats. Use only with trusted clients. See [handoff risks and Windows requirements](OVERVIEW.md).

![Working and Sleeping timer states](assets/activity.png)

## Install

Use Paseo 0.21.2 or later with Node.js 24 and npm on the host. Install from Git with the following command.

```sh
paseo plugin add git:xzm941012/paseo-chatgpt-theme
```

For an existing Git installation run `paseo plugin update chatgpt-theme`. A directory installation continues to use local files.

![Sidebar with a host filter and sample projects](assets/sidebar.png)

## Development

Run `npm ci --ignore-scripts`, `npm run typecheck` and `npm test`. The tests use fixtures for process handoff.
