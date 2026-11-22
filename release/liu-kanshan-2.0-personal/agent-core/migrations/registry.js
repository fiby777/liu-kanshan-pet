/**
 * 数据布局版本目录。
 *
 * 每次发布只登记“需要迁移”的数据类型；未登记的数据视为当前版本。
 * 结构版本集中在 version.json（dataSchemaVersion），不在各个存储文件中重复维护。
 */
export const DATA_SCHEMA_VERSION = 1;

export const DATA_TYPES = Object.freeze([
  { key: "agentTasks", path: "agent/tasks.json", version: DATA_SCHEMA_VERSION, label: "Agent 任务" },
  { key: "context", path: "context", version: DATA_SCHEMA_VERSION, label: "会话上下文" },
  { key: "knowledgeBase", path: "knowledge-base/state.json", version: DATA_SCHEMA_VERSION, label: "个人知识库" },
  { key: "learning", path: "learning/state.json", version: DATA_SCHEMA_VERSION, label: "学习记录" },
  { key: "researchTasks", path: "research-tasks", version: DATA_SCHEMA_VERSION, label: "研究任务" },
  { key: "researchContent", path: "research-content", version: DATA_SCHEMA_VERSION, label: "研究正文缓存" },
  { key: "models", path: "models.json", version: DATA_SCHEMA_VERSION, label: "模型配置" },
  { key: "modelRouting", path: "model-routing.json", version: DATA_SCHEMA_VERSION, label: "模型路由配置" },
]);

/**
 * 默认迁移链。新版本在末尾追加，绝不修改已发布迁移。
 * 迁移函数必须是同步、幂等、只做数据布局变更。
 */
export const DEFAULT_MIGRATIONS = Object.freeze([
  {
    version: 1,
    id: "001-init-data-layout",
    description: "建立 0.39 数据布局目录并记录基线版本",
    run({ ensureDirs }) {
      ensureDirs([
        "agent",
        "context",
        "knowledge-base",
        "learning",
        "research-tasks",
        "research-content",
        "backups",
        "migration-backups",
      ]);
    },
  },
]);

export function migrationsAfter(currentVersion, targetVersion = DATA_SCHEMA_VERSION, migrations = DEFAULT_MIGRATIONS) {
  return migrations
    .filter((item) => Number.isInteger(item.version) && item.version > currentVersion && item.version <= targetVersion)
    .sort((a, b) => a.version - b.version);
}
