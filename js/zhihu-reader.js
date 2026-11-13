/**
 * 刘看山 AI 桌宠 · 阶段九
 * 知乎读取兼容层
 *
 * 阶段九的内容识别、适配器、标准化与校验已经迁移到 js/zhihu-content.js。
 * 本文件保留原有的 window.LiuKanshanReader.readCurrentZhihuPage() 接口，
 * 供旧调用方继续使用；返回值同时包含阶段九的新字段与旧的兼容字段。
 */
(() => {
  "use strict";

  const CONTENT_API = window.LiuKanshanContent;
  const MAX_CHARS = CONTENT_API ? CONTENT_API.MAX_CHARS : 8000;

  function createFailure(message) {
    return {
      success: false,
      platform: "zhihu",
      content_type: "unknown",
      confidence: 0,
      title: "",
      author: "",
      publish_time: "",
      url: location.href,
      content: "",
      sections: [],
      images: [],
      selected_text: false,
      source: "visible_page",
      is_truncated: false,
      extraction_status: "failed",
      warnings: [],
      char_count: 0,
      message: message || "读取失败，请稍后重试。",
      sourceType: "unknown",
      truncated: false,
    };
  }

  function readCurrentZhihuPage(options) {
    if (!CONTENT_API || typeof CONTENT_API.extractZhihuContent !== "function") {
      return createFailure("内容引擎没有正确加载，请刷新页面后重试。");
    }
    try {
      return CONTENT_API.extractZhihuContent(options || {});
    } catch (error) {
      console.warn("[刘看山] 读取知乎页面异常", error && error.message);
      return createFailure("读取页面时出现异常，请刷新页面后重试。");
    }
  }

  window.LiuKanshanReader = {
    MAX_CHARS,
    readCurrentZhihuPage,
  };
})();
