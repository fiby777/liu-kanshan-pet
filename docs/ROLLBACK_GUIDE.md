# 回滚指南

程序回滚和数据回滚是两件事。数据结构升级后，只回滚程序可能导致旧程序读不懂新数据。

## 一、判断是否需要数据回滚

```powershell
Invoke-RestMethod http://127.0.0.1:3210/version
```

查看：

- `currentDataSchemaVersion`：磁盘上数据的版本。
- `dataSchemaVersion`：当前程序支持的结构版本。
- `pendingMigrations`：尚未执行的迁移。

如果磁盘数据版本高于即将回滚到的旧程序支持版本，必须先回滚数据或使用兼容补丁。

## 二、查看迁移与备份

```powershell
node "$env:LOCALAPPDATA\Programs\LiuKanshan\app\agent-core\scripts\migrate-data.js" --status
Get-ChildItem "$env:LOCALAPPDATA\LiuKanshan\.data\migration-backups"
```

每个备份目录包含：

```text
migration-backups\<backupId>\
├── manifest.json
└── data\...
```

## 三、数据回滚

1. 停止 Agent Core（开始菜单 → 停止刘看山）。
2. 确认备份存在、文件数量合理、`manifest.json` 可读。
3. 执行：

```powershell
node "$env:LOCALAPPDATA\Programs\LiuKanshan\app\agent-core\scripts\migrate-data.js" --rollback <backupId>
```

4. 命令会恢复业务数据文件，并写入回滚记录。
5. 检查 `--status`，确认数据结构版本回到迁移前。
6. 启动旧程序并检查 `/health`。

`credentials.json` 与 `api-token` 不在迁移备份中，所以不会被回滚覆盖；模型 Key 保留。

## 四、程序回滚

1. 先确认数据版本与旧程序兼容（见第一节），否则先做数据回滚。
2. 运行旧版安装器覆盖程序目录。
3. 启动并检查 `/health`。
4. 浏览器扩展回滚后，在扩展管理页重新加载并刷新知乎页面。

## 五、不能只回滚程序的情况

- 新版本已把数据结构升级并写入 `data-schema.json`。
- 旧程序无法读取新 JSON 字段或布局。
- 迁移已执行但备份未验证。

此时必须同时回滚数据；没有可用备份时，停止继续操作并保留现场。

## 六、限制

- 没有自动程序回滚器，需要手动运行旧安装包。
- 没有云回滚。
- 回滚不恢复浏览器 `chrome.storage.local`；请使用扩展内备份/导入。
- 回滚前必须确认备份可用，未验证的备份不能删除旧程序或旧数据。
