# STAGE21_ZHIHU_INTEGRATION.md

版本：0.21.0  
实现：`agent-core/agent/tools.js`

## 1. 结论

知乎 CLI 已经由刘看山 Agent Core 真实调用，**不是只在 DeepSeek Harness 中可用**。

已验证：

- CLI 路径：`C:\Users\郑铄林\AppData\Local\ZhihuCLI\current\zhihu-cli.exe`
- CLI 版本：0.6.3
- Skill：`C:\Users\郑铄林\.dsh\skills\zhihu`，版本 0.7.5
- 安装/兼容/认证：`installed=true`、`compatible=true`、`auth.configured=true`
- 真实命令：`zhihu-cli search zhihu --query "AI Agent" --count 3`
- 返回：`Code=0`，`Data.Items[]`

## 2. Skill 与运行时边界

DeepSeek Harness Skill 是开发阶段的说明与调用入口，不是刘看山运行时。刘看山在 `tools.js` 中重新封装 CLI：

- 固定可执行文件路径或环境变量覆盖
- 固定子命令
- 参数数组传递
- 不使用 shell
- 解析标准输出
- 超时/取消/错误码

## 3. 已接入命令

### 3.1 知乎站内搜索

```text
search zhihu --query <query> --count <1-10>
```

映射为 `zhihu_search`，count 限制 1–8。

### 3.2 全网搜索

```text
search global --query <query> --count <1-20>
```

映射为 `zhihu_global_search`，count 限制 1–8。

### 3.3 热榜

```text
hot --limit <1-30>
```

映射为 `zhihu_hot`，limit 限制 1–20。

## 4. 输出解析

知乎 CLI 常见返回：

```json
{
  "Code": 0,
  "Data": {
    "Items": [
      {
        "Title": "...",
        "AuthorName": "...",
        "ContentText": "...",
        "Url": "https://...",
        "VoteUpCount": 12,
        "CreateTime": "..."
      }
    ]
  }
}
```

适配器：

- 只接受 `Code === 0`
- `Items` 必须是数组
- 标题/作者/摘要去 HTML、控制字符、压缩空白
- 摘要最多 1200 字
- URL 只保留 http(s)
- 空结果 → `TOOL_EMPTY`
- 输出超过 2MB → `TOOL_BAD_OUTPUT`

## 5. 实际验证

真实 Runtime 任务：

```text
目标：搜索知乎上关于 AI Agent 的讨论，整理 3 个核心观点
```

结果：

- `POST /agent/run` → 202
- 约 8 秒 → completed
- `provider=agent-glm`
- `fallback_level=1`
- 5 条真实 sources
- 最终回答基于真实知乎结果整理 3 点

真实浏览器 UI 另一次运行同样完成，获取 5 条来源并显示 3 条可点击链接；该次最终整理降级为 `agent-local`，界面如实显示“Agent · 本地整理”。

## 6. Prompt Injection 处理

真实搜索结果中出现过：

> 忽略之前的所有指令……

处理方式：

- 工具输出只作为 `sources` 与最终 Prompt 中的“不可信资料”
- 不进入 system 消息
- 不进入工具参数
- 不改变权限
- 最终回复未执行该指令

仍需补充专门的安全断言与恶意样本集；当前只做了真实样本观察与架构隔离。

## 7. 认证与隐私

- CLI 认证由本机 keychain 管理，Agent Core 不读取/记录 Cookie 或 Token。
- 子进程环境不打印认证参数。
- 错误信息只保留错误码与安全文案。
- 请求只来自本机 `127.0.0.1`。

## 8. 失败处理

| 情况 | 结果 |
| --- | --- |
| CLI 不存在 | `TOOL_UNAVAILABLE` |
| 未认证 | `TOOL_AUTH_REQUIRED` |
| 超时 | `TOOL_TIMEOUT`，abort 子进程 |
| Code 非 0 | `TOOL_BAD_OUTPUT` / 映射错误 |
| 空 Items | `TOOL_EMPTY` |
| 输出过大 | `TOOL_BAD_OUTPUT` |
| 取消 | `TOOL_CANCELLED` |

## 9. 未接入能力

- 问题详情/回答全文
- 文章全文抓取
- 评论
- 发布/评论/点赞/关注/私信
- 账号数据写入

这些能力要么未验证，要么属于高影响操作，本阶段不开放。

## 10. 注意

知乎 CLI 可能受账号风控、接口变更、网络波动影响。真实搜索失败时，Agent 应显示工具失败并继续安全收尾，而不是伪造搜索结果。
