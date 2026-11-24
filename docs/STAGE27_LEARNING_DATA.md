# 阶段二十七：学习数据与错题本

## 1. 存储

所有学习数据使用 `chrome.storage.local`，键与上限：

| 键 | 内容 | 上限 |
| --- | --- | --- |
| `learningMistakes` | 错题 | 500 |
| `learningGoals` | 学习目标 | 40 |
| `learningRecords` | 学习记录 | 500 |
| `learningReviews` | 复习记录 | 1000 |
| `learningMastery` | 知识点掌握度 | 300 |

数据格式异常时模块回退为空集并给出警告，不删除原始异常数据；不会让学习页崩溃。

## 2. 错题

```text
id, subject, chapter, topic, question, userAnswer, correctAnswer,
errorType, reason, solutionSteps[], source, note, mastery,
reviewCount, lastReviewedAt, reviewDueAt, createdAt, updatedAt
```

- 错误类型：概念理解、公式使用、计算、审题、推理、方法选择、知识遗忘、其他。
- 掌握状态：`unlearned`、`learning`、`basic`、`mastered`、`review`。
- 重复添加按题干/知识点/学科判定；重复时返回已有记录，不创建第二份。
- 添加必须由用户点击“保存到错题本”或表单提交，模型不能自动写入。
- 删除在 UI 中执行；不批量删除用户未选中的记录。

## 3. 目标与记录

学习目标：

```text
id, title, subject, topic, targetDate, progress, status(active|done), note,
createdAt, updatedAt
```

学习记录：

```text
id, date, subject, topic, knowledgePoints[], minutes, completedTasks[],
completedPractice, feedback, summary, createdAt
```

学习记录只在用户完成一次学习动作后写入；没有可靠计时时不伪造“学习时长”。

## 4. 复习

- 复习间隔：1、3、7、14、30、60 天，可调整。
- 到期错题按用户时区日期筛选。
- 复习反馈：完全掌握、基本掌握、仍不熟悉、重新讲解。
- 反馈更新 `mastery`、`reviewCount`、`lastReviewedAt`、`reviewDueAt`，并追加 `learningReviews`。
- 已完成/已掌握记录不会重复生成相同复习任务。

## 5. 导出/导入

`exportBundle()` 输出 JSON（version=2），包含上述五类数据；`importBundle()` 按 id 合并、同内容去重、不删除现有数据。导入前校验版本/结构，失败返回明确错误。

## 6. 与长期记忆的边界

错题正文、完整答案和每次学习对话不进入长期记忆。只有用户明确确认的学习偏好（例如“讲题时先给提示”）才进入阶段二十六的长期记忆系统。
