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
  const WEB_API = window.LiuKanshanWeb;
  const IS_ZHIHU_PAGE =
    /(^|\.)zhihu\.com$/i.test(location.hostname) &&
    (/\/(question|answer|p|pin|zvideo)\//i.test(location.pathname) ||
      Boolean(
        document.querySelector(
          ".QuestionHeader, .AnswerItem, .Post-RichText, #js_content, .RichText, .PinItem, .ZVideo"
        )
      ));
  const MAX_CHARS = IS_ZHIHU_PAGE
    ? CONTENT_API ? CONTENT_API.MAX_CHARS : 8000
    : WEB_API ? WEB_API.MAX_CHARS : 8000;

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
    if (IS_ZHIHU_PAGE) {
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
    const isZhihuHost = /(^|\.)zhihu\.com$/i.test(location.hostname);
    const isWebArticlePath = /^\/web\/article\b/i.test(location.pathname);
    if (isZhihuHost && !isWebArticlePath) {
      return createFailure("未能识别当前知乎页面类型，可以选中页面中的文字进行总结。");
    }
    if (!WEB_API || typeof WEB_API.extractWebContent !== "function") {
      return createFailure("网页内容引擎没有正确加载，请重新打开页面后重试。");
    }
    try {
      const result = WEB_API.extractWebContent(options || {});
      return Object.assign({}, result, {
        platform: "web",
        sourceType: result.sourceType || "web_article",
        typeLabel: result.typeLabel || "网页文章",
      });
    } catch (error) {
      console.warn("[刘看山] 读取网页异常", error && error.message);
      return createFailure("读取网页时出现异常，请稍后重试。");
    }
  }

  window.LiuKanshanReader = {
    MAX_CHARS,
    readCurrentZhihuPage,
  };
})();
