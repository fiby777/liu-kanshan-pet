# 阶段二十八测试报告

## 自动化结果

| 项目 | 结果 |
| --- | --- |
| 后端 `npm test` | **409/409 PASS**（31 个测试文件） |
| `test-reading-engine.js` | **6/6 PASS** |
| `test-reading-server.js` | **4/4 PASS** |
| 浏览器 `stage28.js` | **7/7 PASS** |
| 浏览器全量回归 | functional 28、stage9 16、stage10 9、stage11 10、stage12 8、stage13 6、stage13-semantic 6、stage14 9、stage15 7、stage16 11、stage17 10、stage17-chat 8、stage19 8、stage20 7、stage21 6、stage23 8、stage24 4、stage25 5、stage26 7、stage27 8、stage28 7、edge 7，全部 PASS |
| `stage18` 发布验收 | **6/6 PASS** |
| `package-smoke` | PASS（0.28.0） |
| `stage28` 实测项 | 通用提取/元数据、导航侧栏评论页脚排除、章节偏移、表格列表引用、普通网页摘要+追问+保存资料、Mock 结构化摘要、partial 标记 |

## 已测能力

- 普通网页：标题、URL、作者 meta、发布时间、正文、标题层级、章节字符偏移、列表、表格、引用。
- 排除：nav、aside、comments、footer、广告推荐。
- 普通网页通过扩展图标注入后，页面辅助读取、`/reading` analyze、摘要卡片、原文追问、保存资料、资料库列表即时更新。
- `/reading` 服务端：正常 analyze、ask 历史、空正文/超长/模型失败。
- 知乎旧链路未改动；本阶段未对知乎全量回归做单独截图。

## 未测 / 限制

- **PASS（真实 GLM）**：`/reading` analyze/ask/study 各一次真实调用返回 200，provider=glm；短样本结构完整已核对。更长文章的质量与遗漏率未评估。
- **NOT TESTED**：真实 Chrome（当前使用 Edge headless）、Service Worker 重启恢复。
- **PARTIAL**：长文章分层摘要只在服务端/引擎测试覆盖，未用真实长网页 + 真实模型验证。
- **PARTIAL**：文章转学习资料后端 `study` 已真实 PASS，但前端确认入口未完成。
- **部分实现**：文章转学习资料尚未接入前端确认入口；`/reading` 的 `study` 后端能力已具备，但 UI 未提供“生成笔记/练习”按钮。
- 发布包：0.28.0；ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准；`stage18` 6/6、package-smoke PASS。

## 回归

完整浏览器回归全部通过；新通用阅读分支未破坏知乎原有链路。
