from pathlib import Path
p = Path('tests/browser/mock-agent-core.js')
s = p.read_text(encoding='utf-8')
old = '''            analysis: { summary: { topic: "测试主题", main_point: "测试观点" }, viewpoints: [] },
'''
new = '''            analysis: {
              summary: { topic: "测试主题", main_point: "测试观点" },
              viewpoints: [
                { viewpointId: "vp1", content: "Agent 架构决定成本结构。", explanation: "作者认为架构是资源分配问题", author: "长文作者", sourceUrl: "https://www.zhihu.com/question/1/answer/1", viewpointType: "opinion", confidence: "high", source: { title: "测试来源", url: "https://www.zhihu.com/question/1/answer/1" } },
                { viewpointId: "vp2", content: "模型能力仍在快速提升。", explanation: "引用模型迭代数据", author: "小林", sourceUrl: "https://www.zhihu.com/question/1/answer/2", viewpointType: "fact", confidence: "medium", source: { title: "另一来源", url: "https://www.zhihu.com/question/1/answer/2" } },
              ],
            },
'''
assert old in s
s = s.replace(old, new, 1)
old2 = '''          quality: { score: 72, summaryOnly: true, sourceCount: 1 },
        };
'''
new2 = '''          quality: { score: 72, summaryOnly: true, sourceCount: 1 },
        };
        task.reportMeta = { title: "", favorite: false, topicId: "", tags: [], savedAt: "", updatedAt: "" };
'''
assert old2 in s
s = s.replace(old2, new2, 1)
old3 = '''      if (req.method === "DELETE" && !action) {
'''
new3 = '''      if (req.method === "PATCH" && action === "report-meta") {
        if (!task.report) {
          sendJson(404, { success: false, error: { code: "RESEARCH_REPORT_NOT_FOUND", message: "该任务还没有可管理的报告" } });
          return;
        }
        const current = task.reportMeta || {};
        task.reportMeta = {
          ...current,
          ...(payload && typeof payload === "object" ? payload : {}),
          updatedAt: new Date().toISOString(),
          savedAt: current.savedAt || new Date().toISOString(),
        };
        task.updatedAt = new Date().toISOString();
        sendJson(200, { success: true, data: { task: researchTaskPayload(task) } });
        return;
      }
      if (req.method === "DELETE" && !action) {
'''
assert old3 in s
s = s.replace(old3, new3, 1)
p.write_text(s, encoding='utf-8')
print('mock report meta/viewpoints added')
