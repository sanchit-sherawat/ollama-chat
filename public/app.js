const STORAGE_KEY = "ollama-chatgpt-clone";

const state = {
  conversations: [],
  activeConversationId: null,
  models: [],
  defaultModel: "llama3",
  busy: false,
  saveTimers: new Map()
};

const elements = {
  chatForm: document.querySelector("#chatForm"),
  chatInput: document.querySelector("#chatInput"),
  chatTitle: document.querySelector("#chatTitle"),
  conversationCount: document.querySelector("#conversationCount"),
  conversationList: document.querySelector("#conversationList"),
  messageStream: document.querySelector("#messageStream"),
  messageTemplate: document.querySelector("#messageTemplate"),
  modelSelect: document.querySelector("#modelSelect"),
  newChatButton: document.querySelector("#newChatButton"),
  sendButton: document.querySelector("#sendButton"),
  statusBadge: document.querySelector("#statusBadge"),
  systemPrompt: document.querySelector("#systemPrompt"),
  promptChips: [...document.querySelectorAll(".prompt-chip")]
};

function uid() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getActiveConversation() {
  return state.conversations.find((entry) => entry.id === state.activeConversationId) ?? null;
}

function saveState() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      conversations: state.conversations,
      activeConversationId: state.activeConversationId
    })
  );
}

function queueConversationSave(conversationId, delay = 350) {
  const existingTimer = state.saveTimers.get(conversationId);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  const timer = setTimeout(async () => {
    state.saveTimers.delete(conversationId);
    const conversation = state.conversations.find((entry) => entry.id === conversationId);
    if (!conversation) {
      return;
    }

    try {
      await fetch(`/api/conversations/${conversationId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(conversation)
      });
    } catch {
      elements.statusBadge.textContent = "Saved locally, sync pending";
    }
  }, delay);

  state.saveTimers.set(conversationId, timer);
}

function loadState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    state.conversations = Array.isArray(parsed.conversations) ? parsed.conversations : [];
    state.activeConversationId = parsed.activeConversationId ?? state.conversations[0]?.id ?? null;
  } catch {
    state.conversations = [];
    state.activeConversationId = null;
  }
}

function createConversation() {
  const conversation = {
    id: uid(),
    title: "New conversation",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    systemPrompt: "",
    model: state.defaultModel,
    messages: []
  };

  state.conversations.unshift(conversation);
  state.activeConversationId = conversation.id;
  saveState();
  render();
  queueConversationSave(conversation.id, 0);
  return conversation;
}

function ensureConversation() {
  return getActiveConversation() ?? createConversation();
}

function setBusy(nextBusy) {
  state.busy = nextBusy;
  elements.sendButton.disabled = nextBusy;
  elements.chatInput.disabled = nextBusy;
  elements.systemPrompt.disabled = nextBusy;
  elements.modelSelect.disabled = nextBusy;
  elements.statusBadge.textContent = nextBusy ? "Thinking..." : "Ready";
}

function formatTimestamp(value) {
  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  });
}

function renderConversations() {
  elements.conversationCount.textContent = `${state.conversations.length}`;
  elements.conversationList.innerHTML = "";

  for (const conversation of state.conversations) {
    const button = document.createElement("button");
    button.className = "conversation-item";
    if (conversation.id === state.activeConversationId) {
      button.classList.add("is-active");
    }
    button.type = "button";
    button.innerHTML = `
      <span class="conversation-item__title">${escapeHtml(conversation.title)}</span>
      <span class="conversation-item__meta">${escapeHtml(formatTimestamp(conversation.updatedAt))}</span>
    `;
    button.addEventListener("click", () => {
      state.activeConversationId = conversation.id;
      saveState();
      render();
    });
    elements.conversationList.appendChild(button);
  }
}

function renderMessages() {
  const conversation = getActiveConversation();
  elements.messageStream.innerHTML = "";

  if (!conversation || !conversation.messages.length) {
    elements.messageStream.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__card">
          <p class="eyebrow">Start here</p>
          <h3>Ask anything</h3>
          <p>Use the composer below to begin a conversation with your local Ollama model.</p>
        </div>
      </div>
    `;
    return;
  }

  const list = document.createElement("div");
  list.className = "message-list";

  for (const message of conversation.messages) {
    const fragment = elements.messageTemplate.content.cloneNode(true);
    const article = fragment.querySelector(".message");
    const role = fragment.querySelector(".message__role");
    const body = fragment.querySelector(".message__body");
    role.textContent = message.role === "assistant" ? "Assistant" : "You";
    body.innerHTML = renderRichText(message.content);
    if (message.role === "user") {
      article.classList.add("message--user");
    }
    list.appendChild(fragment);
  }

  elements.messageStream.appendChild(list);
  bindCodeCopyButtons();
  elements.messageStream.scrollTop = elements.messageStream.scrollHeight;
}

function renderModels() {
  elements.modelSelect.innerHTML = "";
  const models = state.models.length ? state.models : [{ name: state.defaultModel }];

  for (const model of models) {
    const option = document.createElement("option");
    option.value = model.name;
    option.textContent = model.name;
    elements.modelSelect.appendChild(option);
  }

  const conversation = getActiveConversation();
  elements.modelSelect.value = conversation?.model ?? state.defaultModel;
}

function render() {
  const conversation = getActiveConversation();
  elements.chatTitle.textContent = conversation?.title ?? "New conversation";
  elements.systemPrompt.value = conversation?.systemPrompt ?? "";
  renderConversations();
  renderModels();
  renderMessages();
}

function updateConversation(conversationId, updater) {
  state.conversations = state.conversations.map((conversation) => {
    if (conversation.id !== conversationId) {
      return conversation;
    }
    return updater(conversation);
  });
  saveState();
  render();
  queueConversationSave(conversationId);
}

function summarizeTitle(content) {
  return content.trim().split(/\s+/).slice(0, 6).join(" ").slice(0, 60) || "New conversation";
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function applyInlineFormatting(value) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>");
}

function renderTextBlock(value) {
  return value
    .split(/\n{2,}/)
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) {
        return "";
      }

      const bulletLines = trimmed
        .split("\n")
        .every((line) => /^(\-|\*|\d+\.)\s+/.test(line.trim()));

      if (bulletLines) {
        const items = trimmed
          .split("\n")
          .map((line) => line.trim().replace(/^(\-|\*|\d+\.)\s+/, ""))
          .map((line) => `<li>${applyInlineFormatting(line)}</li>`)
          .join("");
        return `<ul>${items}</ul>`;
      }

      if (/^#{1,3}\s+/.test(trimmed)) {
        const level = Math.min(trimmed.match(/^#+/)[0].length, 3);
        const content = trimmed.replace(/^#{1,3}\s+/, "");
        return `<h${level + 2}>${applyInlineFormatting(content)}</h${level + 2}>`;
      }

      return `<p>${applyInlineFormatting(trimmed).replace(/\n/g, "<br>")}</p>`;
    })
    .join("");
}

function renderRichText(value) {
  const segments = [];
  const pattern = /```([\w-]+)?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(value)) !== null) {
    const [fullMatch, language = "", code] = match;
    const textBefore = value.slice(lastIndex, match.index);
    if (textBefore.trim()) {
      segments.push(renderTextBlock(textBefore));
    }

    segments.push(`
      <div class="code-block">
        <div class="code-block__header">
          <span>${escapeHtml(language || "code")}</span>
          <button class="code-copy-button" type="button" data-code="${encodeURIComponent(code)}">Copy</button>
        </div>
        <pre><code>${escapeHtml(code)}</code></pre>
      </div>
    `);
    lastIndex = match.index + fullMatch.length;
  }

  const trailing = value.slice(lastIndex);
  if (trailing.trim()) {
    segments.push(renderTextBlock(trailing));
  }

  return segments.join("") || `<p></p>`;
}

function bindCodeCopyButtons() {
  for (const button of document.querySelectorAll(".code-copy-button")) {
    if (button.dataset.bound === "true") {
      continue;
    }

    button.dataset.bound = "true";
    button.addEventListener("click", async () => {
      const code = decodeURIComponent(button.dataset.code ?? "");
      try {
        await navigator.clipboard.writeText(code);
        const original = button.textContent;
        button.textContent = "Copied";
        setTimeout(() => {
          button.textContent = original;
        }, 1200);
      } catch {
        button.textContent = "Failed";
        setTimeout(() => {
          button.textContent = "Copy";
        }, 1200);
      }
    });
  }
}

async function loadModels() {
  try {
    const response = await fetch("/api/models");
    if (!response.ok) {
      throw new Error("Unable to load models");
    }
    const data = await response.json();
    state.models = data.models ?? [];
    state.defaultModel = data.defaultModel ?? "llama3";
  } catch {
    state.models = [{ name: "llama3" }];
    state.defaultModel = "llama3";
    elements.statusBadge.textContent = "Using fallback model";
  }
}

async function loadConversationsFromServer() {
  const response = await fetch("/api/conversations");
  if (!response.ok) {
    throw new Error("Unable to load conversations");
  }

  const data = await response.json();
  state.conversations = Array.isArray(data.conversations) ? data.conversations : [];
  state.activeConversationId = state.conversations.some((entry) => entry.id === state.activeConversationId)
    ? state.activeConversationId
    : state.conversations[0]?.id ?? null;
  saveState();
  render();
}

async function sendMessage(text) {
  const conversation = ensureConversation();
  const trimmed = text.trim();
  if (!trimmed || state.busy) {
    return;
  }

  const userMessage = { role: "user", content: trimmed };
  updateConversation(conversation.id, (current) => ({
    ...current,
    title: current.messages.length ? current.title : summarizeTitle(trimmed),
    updatedAt: new Date().toISOString(),
    systemPrompt: elements.systemPrompt.value.trim(),
    model: elements.modelSelect.value || current.model || state.defaultModel,
    messages: [...current.messages, userMessage]
  }));

  elements.chatInput.value = "";
  setBusy(true);

  const latestConversation = getActiveConversation();
  const payload = {
    message: trimmed,
    messages: latestConversation.messages.slice(0, -1),
    systemPrompt: latestConversation.systemPrompt,
    model: latestConversation.model
  };

  try {
    updateConversation(conversation.id, (current) => ({
      ...current,
      updatedAt: new Date().toISOString(),
      messages: [...current.messages, { role: "assistant", content: "" }]
    }));

    const response = await fetch("/api/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.details || data.error || "Request failed");
    }

    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    let assistantReply = "";

    if (!reader) {
      throw new Error("Streaming is not available in this browser.");
    }

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      assistantReply += decoder.decode(value, { stream: true });
      updateConversation(conversation.id, (current) => ({
        ...current,
        updatedAt: new Date().toISOString(),
        messages: current.messages.map((message, index) =>
          index === current.messages.length - 1 && message.role === "assistant"
            ? { ...message, content: assistantReply }
            : message
        )
      }));
    }

    assistantReply += decoder.decode();
    updateConversation(conversation.id, (current) => ({
      ...current,
      updatedAt: new Date().toISOString(),
      messages: current.messages.map((message, index) =>
        index === current.messages.length - 1 && message.role === "assistant"
          ? { ...message, content: assistantReply || "No response returned." }
          : message
      )
    }));
  } catch (error) {
    updateConversation(conversation.id, (current) => ({
      ...current,
      updatedAt: new Date().toISOString(),
      messages: current.messages.map((message, index) =>
        index === current.messages.length - 1 && message.role === "assistant"
          ? {
              role: "assistant",
              content: `I could not reach Ollama.\n\n${error.message}`
            }
          : message
      )
    }));
  } finally {
    setBusy(false);
  }
}

elements.newChatButton.addEventListener("click", () => {
  createConversation();
});

elements.modelSelect.addEventListener("change", (event) => {
  const conversation = ensureConversation();
  updateConversation(conversation.id, (current) => ({
    ...current,
    model: event.target.value,
    updatedAt: new Date().toISOString()
  }));
});

elements.systemPrompt.addEventListener("change", (event) => {
  const conversation = ensureConversation();
  updateConversation(conversation.id, (current) => ({
    ...current,
    systemPrompt: event.target.value,
    updatedAt: new Date().toISOString()
  }));
});

elements.chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await sendMessage(elements.chatInput.value);
});

elements.chatInput.addEventListener("keydown", async (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    await sendMessage(elements.chatInput.value);
  }
});

for (const chip of elements.promptChips) {
  chip.addEventListener("click", () => {
    elements.chatInput.value = chip.dataset.prompt ?? "";
    elements.chatInput.focus();
  });
}

async function init() {
  loadState();
  render();
  await loadModels();

  try {
    await loadConversationsFromServer();
  } catch {
    elements.statusBadge.textContent = "Offline cache";
  }

  if (!state.conversations.length) {
    createConversation();
  } else {
    render();
  }
}

init();
