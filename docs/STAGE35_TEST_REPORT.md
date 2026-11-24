# 阶段三十五测试报告：个人知识库与知识图谱

> 版本：0.35.0
> 测试日期：2026-11-20
> 区分单元、HTTP、Mock 浏览器、真实服务/模型；未执行项明确标记。

## 1. 结论

阶段三十五的主链路（资产、收藏/卡片、专题、标签、关系/图谱、检索、研究沉淀、Agent 工具、知识空间）已通过自动化测试。AI 自动标签、真实研究中沉淀、真实 Agent 复用与 KB 备份恢复仍是部分/未测项，不能宣称全部生产级完成。

## 2. 后端

| 套件 | 结果 |
| --- | --- |
| 主后端 `agent-core` | **453/453 PASS** |
| 知识引擎 | **6/6 PASS** |
| 知识 HTTP | **4/4 PASS** |
| KB 服务 + HTTP | **8/8 PASS** |
| **合计** | **471/471 PASS** |

覆盖：

- 资产创建/读取/更新/软删除/来源去重/备注保护。
- 专题父子、标签合并与计数、资产加入/移除。
- 关系方向/去重、图谱、删除引用清理。
- 全局搜索筛选、研究沉淀幂等、导出导入合并不覆盖。
- Agent 22 工具白名单、参数、只读/写权限。
- HTTP 认证、错误结构、2MB 限制。

## 3. 浏览器（Mock Agent Core）

以下全部通过（详细输出见 `tests/browser/stage35-regression.log`）：

| 测试 | 结果 |
| --- | --- |
| stage9 | 16/16 PASS |
| stage10 | 9/9 PASS |
| stage11 | 10/10 PASS |
| stage12 | 8/8 PASS |
| stage13 | 6/6 PASS |
| stage13-semantic | 6/6 PASS |
| stage14 | 9/9 PASS |
| stage15 | 7/7 PASS |
| stage16 | 11/11 PASS |
| stage17 | 10/10 PASS |
| stage17-chat | 8/8 PASS |
| stage19 | 8/8 PASS |
| stage20 | 7/7 PASS |
| stage21 | 6/6 PASS |
| stage23 | 8/8 PASS |
| stage24 | 4/4 PASS |
| stage25 | 5/5 PASS |
| stage26 | 7/7 PASS |
| stage27 | 8/8 PASS |
| stage28 | 4/4 PASS |
| stage29 | 3/3 PASS |
| stage30 | 7/7 PASS |
| stage32 | 4/4 PASS |
| stage33 | 4/4 PASS |
| stage34 | 3/3 PASS |
| **stage35** | **5/5 PASS** |
| functional | 28/28 PASS |
| edge-cases | 7/7 PASS |

阶段三十五浏览器覆盖：入口/真实统计、保存/详情、检索与空态、专题/标签/图谱/关系、编辑/归档、专题/标签加入、研究完成→存入知识库、失败错误提示。

## 4. 真实环境

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| 真实 KB HTTP 创建/搜索/更新/图谱/删除 | PASS | 真实 Agent Core 3210、本地 Token；创建→检索→更新→图谱→删除，删除后检索不到；测试资产已清理 |
| Agent 真实调用 KB 工具 | PASS（能力） | 真实 GLM Agent 任务调用 `kb_search`，找到并引用本地知识标题；但随后仍调用全网搜索，未做到知识足够即停止 |
| 真实 GLM 对话/研究回归 | 未在本阶段重跑 | 阶段三十四已通过；本阶段未改动聊天/研究主链 |
| 真实知乎固定 A/B 页面 | **BLOCKED** | 当前自动化环境无真实登录态；本阶段未改动提取器，不伪造通过 |
| 真实加密备份包含 KB | **NOT TESTED** | 代码路径覆盖 `.data`，但未做 KB 专项端到端恢复 |
| AI 自动标签完整闭环 | **PARTIAL** | 服务/接口基础存在，前端推荐确认闭环未完整 |

## 5. 未测与风险

1. 浏览器测试使用 Mock Agent Core；研究沉淀真实 HTTP 有单元/HTTP 覆盖，研究→KB 的浏览器真实服务联调未做。
2. 字符检索不是语义向量检索；大数据量性能未压测；Agent 知识足够时仍可能继续外部搜索。
3. 图谱只做轻量 SVG，大图布局/分页展开未验证。
4. 真实知乎页面可能受登录/40362/网络限制；本阶段没有宣称通过。
5. KB 与安全备份的关系需在发布前进一步确认。

## 6. 发布验证

发布包重建后执行 `stage18` **6/6 PASS**、`package-smoke` PASS；release 版本 0.35.0。

- ZIP：`release/liu-kanshan-2.0-personal-release.zip`
- 发布目录：`release/liu-kanshan-2.0-personal/`
- 最终大小与 SHA-256 以 `release/SHA256.txt` 及最终交付说明为准。
