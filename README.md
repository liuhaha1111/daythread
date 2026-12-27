# Daythread

Keep a project journal, reading diary or research log in one Markdown note. Daythread groups entries into dated cards and adds a searchable timeline to the sidebar. Jump to an earlier entry, then return to the exact selection you were editing.

[中文使用说明 · 日笺](./README.zh-CN.md) · [Community listing](https://community.obsidian.md/plugins/daythread) · [Releases](https://github.com/liuhaha1111/daythread/releases)

**Author** [techcat](https://community.obsidian.md/users/techcat) · **Version** 1.0.5 · **Platform** Obsidian desktop 1.15.1 or later. Tested on Windows. The interface is in Chinese.

![Dated cards in Live Preview with a searchable timeline in the right sidebar](./docs/live-preview.png)

## Get started

1. Open an existing Markdown note in Live Preview. Open the command palette and search for Daythread.
2. Select **打开时间轴** (Open timeline), then choose **记录今天** (Write today). A second click takes you back to today's card. Opening a note alone does not create a card.
3. To backfill an entry, use **选择日期** (Choose date). Select an existing date to jump to its card, or confirm creation for an empty date.
4. Search for a phrase or filter by date range. Click **返回上次编辑位置** (Return to last edit) to resume writing. A new edit clears that return position.

You can keep ordinary paragraphs between cards. Insert a card on a blank line, append a timestamped paragraph, or fold older entries. Daythread uses local time and lets you choose a different start hour for the day. Date headings, block IDs and card markers stay in the Markdown file after you disable the plugin.

## Add the next day below a card

In Live Preview, click **下方插入日期** (Insert date below) at the bottom of a card. The calendar suggests the next day. Confirm to insert there, even if you normally keep the newest entry at the top. Choosing a date that already exists takes you to that card.

To write outside the card, press Enter at the end of the last paragraph, then press Enter on the empty last line. You can now write ordinary Markdown or use the timeline to insert a new date there. Use Shift+Enter on the empty line to keep writing inside. To restore normal Enter behavior, switch off **末尾空行回车跳出日期框** in Daythread settings.

Turn on **新日期排在下方** to insert later dates below earlier ones automatically. This preference leaves existing cards in place.

## Installation

Search for **Daythread** under Settings → Community plugins. If installation from the directory is unavailable, download the three assets from the [1.0.5 release](https://github.com/liuhaha1111/daythread/releases/tag/1.0.5).

- [main.js](https://github.com/liuhaha1111/daythread/releases/download/1.0.5/main.js)
- [manifest.json](https://github.com/liuhaha1111/daythread/releases/download/1.0.5/manifest.json)
- [styles.css](https://github.com/liuhaha1111/daythread/releases/download/1.0.5/styles.css)

Place all three files directly in `.obsidian/plugins/daythread/` inside your vault. Refresh the installed plugins list or reopen the vault, then enable Daythread. When upgrading, keep your existing settings file. If you used the earlier experimental plugin, read the [migration notes](./README.zh-CN.md) before enabling this version.

## Privacy and recovery

Daythread is free and works offline. It requires no account, has no telemetry and makes no network requests. It uses your vault path to separate local recovery data and does not scan files outside the vault.

By default, Daythread saves a local copy of a card deleted through its menu for 30 days. This includes the card text, note path, block ID and deletion time. Copies are stored in the app's local IndexedDB database and do not sync with the vault. The recovery bin does not capture edits made in Source mode or deletions of whole files.

Use **打开本机回收区** (Open local recovery bin) in the original note to preview and restore deleted entries. If the note moved, copy the text from the preview. Clear the bin in settings before uninstalling if you want to remove the local copies. Keep separate backups of important notes.

## Development

Use Node.js 24 and npm to build from source.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```

The build writes the plugin to `dist/daythread/` and mirrors the compiled files at the repository root. Obsidian supplies the runtime APIs and CodeMirror modules.

Report problems on [GitHub Issues](https://github.com/liuhaha1111/daythread/issues) with your operating system, app version, plugin version and steps to reproduce. Remove personal notes and paths before sharing examples.

Copyright © 2026 techcat · [MIT License](./LICENSE)
