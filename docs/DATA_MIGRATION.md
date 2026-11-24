# 数据迁移

## 程序与数据分离

程序安装目录：

```text
%LOCALAPPDATA%\Programs\LiuKanshan
```

用户数据目录：

```text
%LOCALAPPDATA%\LiuKanshan
```

启动器设置：

```text
cwd         = %LOCALAPPDATA%\LiuKanshan
LKS_DATA_DIR = %LOCALAPPDATA%\LiuKanshan\.data
```

安装器升级只替换程序目录，不打包、不覆盖以下内容：

- `.data`：Agent 任务、上下文、知识库、学习记录、研究任务/正文、模型普通配置、路由。
- `credentials.json`：DPAPI 保护的模型凭证。
- `api-token`：本机访问令牌。
- `backups`：用户加密备份。
- 浏览器 `chrome.storage.local`：聊天、长期记忆、阅读纸条等。

## 数据结构目录

```text
%LOCALAPPDATA%\LiuKanshan\.data\
├── data-schema.json          # 已应用的数据结构版本
├── migration-backups\        # 迁移前备份
├── agent\tasks.json
├── context\
├── knowledge-base\state.json
├── learning\state.json
├── research-tasks\
├── research-content\
├── models.json
├── model-routing.json
├── credentials.json          # 不进入迁移备份
└── api-token                 # 不进入迁移备份
```

当前 `dataSchemaVersion = 1`。数据类别和各自版本定义在 `agent-core/migrations/registry.js`：

- agentTasks
- context
- knowledgeBase
- learning
- researchTasks
- researchContent
- models
- modelRouting

## 迁移流程

1. 读取 `.data/data-schema.json`。
2. 当前版本等于目标版本：零改动，不创建备份。
3. 计算待执行迁移；按版本顺序执行。
4. 迁移前把 `.data` 复制到 `.data/migration-backups/<id>/data/`。
   - 排除 `credentials.json`、`api-token`、`.env`、`backups/`、`migration-backups/`。
   - 上限 200MB。
5. 迁移步骤必须是幂等、最小、只做布局/字段兼容。
6. 迁移后解析所有 JSON 文件；任一步失败则恢复备份、保留原数据、返回 `backupId`。
7. 成功后原子写 `data-schema.json`，追加历史（最多 50 条）。

## 命令

```powershell
# 查看状态
node agent-core/scripts/migrate-data.js --status

# 应用待执行迁移
node agent-core/scripts/migrate-data.js --apply

# 回滚到指定迁移前备份
node agent-core/scripts/migrate-data.js --rollback migration-20261122T...
```

启动器会在 Agent Core 启动前自动执行 `--apply`；直接运行 `server.js` 时也会在监听端口前执行迁移。失败则不启动服务。

## 配置兼容

- 缺失字段使用安全默认值。
- 不覆盖已有用户设置。
- 不清空 API Key。
- 不重置用户主动关闭的功能。
- 不删除未知字段。
- 不把 Key 或令牌复制进迁移备份。

## 当前限制

- 当前只有基线迁移（建立目录），没有真实历史版本迁移链；升级测试使用构造的旧数据/测试迁移。
- 浏览器 `chrome.storage.local` 不在 Agent Core 迁移范围内，由扩展自身兼容逻辑处理。
- 没有云端迁移、自动更新、自动程序回滚。
- 迁移失败后需要人工检查日志与备份，不会静默修复。
