# 日笺 · Daythread

在同一篇 Obsidian 笔记里按天写日记、跟进项目或记录实验。每一天是一张日期卡片，卡片之间可以穿插普通段落。右侧时间轴只显示当前笔记的记录，方便你查完旧内容再回到刚才写到的地方。

**1.0.2 · 桌面版**　作者 **techcat**。　最低要求为 Obsidian 1.15.1。已在 Windows 上测试，其他桌面系统尚未测试。界面为中文。

[下载 1.0.2 安装包](https://github.com/liuhaha1111/daythread/releases/download/1.0.2/Daythread-1.0.2.zip) · [全部版本](https://github.com/liuhaha1111/daythread/releases) · [English quick start](#english-quick-start)

![在实时预览里编辑日期卡片，右侧时间轴按月份列出当前笔记中的记录](./docs/live-preview.png)

## 手动安装

**从旧版「时光笔记」升级**　两个版本在同一台设备、同一仓库路径下共用本机回收区。若旧版保留期限超过 30 天，请在首次启用新版前找回需要的旧副本，以免新版按默认期限清理。然后仅停用旧版「时光笔记」，保留其他插件的文件与设置。

1. 先备份重要笔记。下载 [Daythread-1.0.2.zip](https://github.com/liuhaha1111/daythread/releases/download/1.0.2/Daythread-1.0.2.zip) 并解压，将 `daythread` 文件夹放入仓库的 `.obsidian/plugins/` 目录。如果更改过仓库的配置目录，请使用实际目录。
2. 确认 `main.js`、`manifest.json`、`styles.css` 三个文件直接位于 `.obsidian/plugins/daythread/` 下。
3. 在「设置 → 第三方插件」中刷新列表，确认信任后启用 **日笺 · Daythread**。若列表没有更新，重新打开仓库。

日笺可直接读取原有日期框，新建日期框会写入 `daythread` 标记，无需批量替换旧标记。升级后请重新配置偏好设置与快捷键。

## 写下第一条记录

打开一篇 Markdown 笔记，切换到**实时预览**，将光标放在空白行。按 `Ctrl+P` 搜索 `Daythread`，运行「打开时间轴」，再点右侧「记录今天」。写完一段后，再点一次会回到今天这张卡片的末尾。

| 想做的事 | 操作 |
| --- | --- |
| 同一天再记一段 | 点卡片底部「追加记录」，默认插入当前时分。普通换行不会加时间。 |
| 补记或写计划 | 点「选择日期」。带圆点的日期可直接查看，空白日期需确认创建。 |
| 查找旧记录 | 搜索关键词或筛选日期范围，点击结果跳转。点「返回上次编辑位置」回到原选区。开始新的编辑会清除返回位置。 |
| 折叠旧内容 | 默认展开最近 7 天和未来计划。可在时间轴切换到全部展开、全部折叠或专注模式。 |
| 改日期或标题 | 点卡片上的「…」，选择「修改日期或标题」并预览。改期保留卡片的原文位置，按旧日期标题建立的链接可能需要更新。 |
| 处理重复日期或标记冲突 | 在命令面板运行「检查日期框与冲突」，对照原文后再决定是否合并或修复。 |

## 隐私、恢复与停用

正文、日期、块 ID 和卡片边界标记保存在原 Markdown 文件中。日笺免费、无需账号，不联网，不采集使用数据。若仓库已开启同步，笔记仍按你的同步设置处理。插件用仓库路径区分当前设备的本地回收区，不会扫描仓库外的文件。

- **删除与恢复**　通过卡片菜单删除整条记录时，默认将原文、笔记路径及删除时间等信息保存在本机 IndexedDB，按仓库区分，保留 30 天。回收副本不随仓库同步。启用回收时若写入副本失败，插件会停止删除。直接编辑源码或删除文件不会生成回收副本。
- **找回记录**　在原笔记中运行「打开本机回收区」，预览后恢复。若笔记已改名或移动，可从预览手动复制原文。撤销、恢复或关闭回收功能都不会立即清除已有副本。插件启动或访问回收区时会清理过期内容。
- **停用与卸载**　停用后仍可阅读和编辑 Markdown，源码中会保留卡片标记。若想去掉某张卡片的标记，可在停用前选择「移除边框」，保留日期、标题、块 ID 和正文。如需移除本机副本，可在卸载前到插件设置中选择「清空本库回收区」。此操作也会清除旧版在本库保留的副本。

## English quick start

Daythread keeps dated entries in one Markdown note. It requires Obsidian desktop 1.15.1 or later. Tested on Windows only. The interface is in Chinese.

If you used the earlier “时光笔记” plugin, restore any deleted entries you still need and disable that plugin first. Both versions share the local recovery bin. Daythread reads existing cards and uses `daythread` markers for new ones.

Place `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/daythread/` and enable **日笺 · Daythread**. In Live Preview, run **日笺 · Daythread → 打开时间轴** from the command palette. Click **记录今天** to write or resume today's entry.

The plugin is free, works offline, and has no account or telemetry. A local IndexedDB database uses your vault path to separate deleted cards. Cards deleted through the plugin menu are kept locally for 30 days by default. Run **打开本机回收区** to restore them. Clear the recovery bin in settings before uninstalling if you want those copies removed.

## 从源码构建与测试

安装成品无需 Node.js。开发使用 Node.js 24 和 npm，在源码根目录运行以下命令。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```

`npm run build` 先检查 TypeScript 类型，再将三个安装文件写入 `dist/daythread/`。Obsidian 和 CodeMirror 由宿主提供。`npm test` 编译并运行 `test/*.test.ts` 中的解析与编辑单元测试，临时文件位于 `.tests/`。

## 反馈与许可证

请在 [GitHub Issues](https://github.com/liuhaha1111/daythread/issues) 提供系统、Obsidian 版本、插件版本和最短复现步骤。请先删去个人笔记、绝对路径及账号信息。

Copyright © 2026 techcat · [MIT License](./LICENSE)
