/**
 * 刘看山桌宠 - 知乎页面入口（阶段 1 MVP）
 *
 * 本阶段只做：
 * - 在知乎页面右下角注入桌宠
 * - 显示 idle 图片
 * - 点击展开对话面板
 * - 使用本地预设回应
 *
 * 不读取知乎页面内容，不发送网络请求，不调用 AI 接口。
 */
(() => {
  "use strict";

  const PET_ID = "liu-kanshan-pet";
  const IDLE_IMAGE = "assets/character/微信图片_20261111220522_43_42.png";
  const WELCOME_TEXT = "你好，我是刘看山。今天有什么想做的？";
  const REPLY_DELAY_MS = 260;

  // 本地预设回应：按顺序匹配，第一条命中即返回。
  const PRESET_REPLIES = [
    {
      pattern: /你好|您好|嗨|哈喽|hello|hi/i,
      reply: "你好呀！今天准备探索什么新知识？",
    },
    {
      pattern: /你是谁|你叫什么|介绍.*自己|刘看山/,
      reply: "我是刘看山，一只住在知乎的北极狐。很高兴在这里陪你。",
    },
    {
      pattern: /谢谢|感谢|辛苦了/,
      reply: "不客气，能帮上忙就好。",
    },
    {
      pattern: /再见|拜拜|晚安/,
      reply: "下次见，我会一直在这里。",
    },
    {
      pattern: /无聊|好累|累了|疲惫/,
      reply: "要不要先休息一下？喝口水，再慢慢来。",
    },
    {
      pattern: /加油|努力|学习|工作/,
      reply: "慢慢来，比较快。今天也一起加油吧。",
    },
  ];

  // 没有命中预设时使用的兜底回应。
  const FALLBACK_REPLIES = [
    "我听见啦。这个功能还在慢慢长大，先陪你聊聊天吧。",
    "嗯嗯，我在听。要不要从今天最想完成的一件小事开始？",
    "这个问题有点意思。等我学会更多本领，再和你认真讨论。",
    "先记下来啦。现在最重要的是保持好心情。",
  ];

  // 防止重复注入：如果页面里已经有桌宠，直接结束。
  if (document.getElementById(PET_ID)) {
    return;
  }

  function createElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) {
      element.className = className;
    }
    if (text !== undefined) {
      element.textContent = text;
    }
    return element;
  }

  function getLocalReply(text) {
    const normalized = text.trim();

    for (const item of PRESET_REPLIES) {
      if (item.pattern.test(normalized)) {
        return item.reply;
      }
    }

    // 用字符编码之和做简单索引，保证同样的输入得到同样的回应。
    const index =
      normalized
        .split("")
        .reduce((sum, character) => sum + character.charCodeAt(0), 0) %
      FALLBACK_REPLIES.length;

    return FALLBACK_REPLIES[index];
  }

  function mountPet() {
    // 再次检查，兼容内容脚本重复执行的情况。
    if (document.getElementById(PET_ID)) {
      return;
    }

    if (!document.body) {
      window.setTimeout(mountPet, 100);
      return;
    }

    const host = createElement("div");
    host.id = PET_ID;

    // 阻止事件冒泡到知乎页面，避免触发知乎自身的点击或快捷键逻辑。
    [
      "click",
      "dblclick",
      "mousedown",
      "mouseup",
      "pointerdown",
      "pointerup",
      "keydown",
      "keypress",
      "keyup",
      "submit",
      "input",
      "change",
      "wheel",
    ].forEach((eventName) => {
      host.addEventListener(eventName, (event) => {
        event.stopPropagation();
      });
    });

    // 桌宠按钮
    const petButton = createElement("button", "lks-pet");
    petButton.type = "button";
    petButton.setAttribute("aria-label", "打开刘看山对话面板");
    petButton.setAttribute("aria-expanded", "false");

    const petFloat = createElement("span", "lks-pet-float");
    const petImage = document.createElement("img");
    petImage.src = chrome.runtime.getURL(IDLE_IMAGE);
    petImage.alt = "刘看山";
    petImage.draggable = false;
    petFloat.appendChild(petImage);
    petButton.appendChild(petFloat);

    // 对话面板
    const panel = createElement("section", "lks-panel");
    panel.setAttribute("aria-label", "刘看山对话面板");
    panel.setAttribute("aria-hidden", "true");

    const header = createElement("div", "lks-header");
    const titleWrap = createElement("div", "lks-title-wrap");
    titleWrap.appendChild(createElement("div", "lks-title", "刘看山"));
    titleWrap.appendChild(
      createElement("div", "lks-subtitle", "本地预设对话")
    );

    const closeButton = createElement("button", "lks-close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "关闭对话面板");
    header.appendChild(titleWrap);
    header.appendChild(closeButton);

    const messages = createElement("div", "lks-messages");
    messages.setAttribute("role", "log");
    messages.setAttribute("aria-live", "polite");

    const form = createElement("form", "lks-form");
    const input = document.createElement("input");
    input.className = "lks-input";
    input.type = "text";
    input.placeholder = "和刘看山说点什么…";
    input.maxLength = 200;
    input.autocomplete = "off";
    input.setAttribute("aria-label", "输入消息");

    const sendButton = createElement("button", "lks-send", "发送");
    sendButton.type = "submit";

    form.appendChild(input);
    form.appendChild(sendButton);

    panel.appendChild(header);
    panel.appendChild(messages);
    panel.appendChild(form);

    host.appendChild(panel);
    host.appendChild(petButton);
    document.body.appendChild(host);

    let isOpen = false;
    let hasGreeted = false;

    function addMessage(text, sender) {
      const row = createElement("div", "lks-msg lks-msg--" + sender);
      const bubble = createElement("div", "lks-bubble", text);
      row.appendChild(bubble);
      messages.appendChild(row);
      messages.scrollTop = messages.scrollHeight;
    }

    function openPanel() {
      if (isOpen) {
        return;
      }
      isOpen = true;
      panel.classList.add("is-open");
      panel.setAttribute("aria-hidden", "false");
      petButton.setAttribute("aria-expanded", "true");

      if (!hasGreeted) {
        addMessage(WELCOME_TEXT, "pet");
        hasGreeted = true;
      }

      window.setTimeout(() => {
        input.focus();
      }, 30);
    }

    function closePanel() {
      isOpen = false;
      panel.classList.remove("is-open");
      panel.setAttribute("aria-hidden", "true");
      petButton.setAttribute("aria-expanded", "false");
    }

    function sendMessage() {
      const text = input.value.trim();
      if (!text) {
        input.focus();
        return;
      }

      addMessage(text, "user");
      input.value = "";
      input.focus();

      const reply = getLocalReply(text);
      window.setTimeout(() => {
        addMessage(reply, "pet");
      }, REPLY_DELAY_MS);
    }

    petButton.addEventListener("click", () => {
      if (isOpen) {
        closePanel();
      } else {
        openPanel();
      }
    });

    closeButton.addEventListener("click", () => {
      closePanel();
      petButton.focus();
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      sendMessage();
    });

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        sendMessage();
      }
    });

    host.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isOpen) {
        closePanel();
        petButton.focus();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountPet, { once: true });
  } else {
    mountPet();
  }
})();
