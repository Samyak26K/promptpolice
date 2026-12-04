// VeriL content script, part 1: page reading (platform strategies), typing-guard rule matching and masking,
// prompt rewrite helpers. Ported unchanged from the hackathon extension; the UI lives in content/ui.js.

const OVERLAY_ID = "safenet-ai-overlay-root";
const ANALYZE_BUTTON_ID = "safenet-ai-analyze-fab";
const FLOATING_ROOT_ID = "safenet-floating-root";
const FLOATING_Z_INDEX = "2147483646";
const DEBOUNCE_MS = 1200;
const STABILIZE_MS = 1000;
const DASHBOARD_BASE_URL = "http://localhost:5173/";
const DASHBOARD_TRANSFER_PARAM = "safenetPayload";
const DASHBOARD_LOGS_PARAM = "safenetAuditLogs";
const DASHBOARD_TRANSFER_HASH_KEY = "safenetTransfer";
const AUDIT_LOG_KEY = "safenet_audit_logs";
const AUDIT_LOG_LIMIT = 50;
const DASHBOARD_TRANSFER_LOG_LIMIT = 15;
const DASHBOARD_TRANSFER_TEXT_LIMIT = 320;
const REALTIME_POLICY_MODE_KEY = "safenet_realtime_policy_mode";
const POLICY_STORAGE_KEY = "safenet_policies";
const REALTIME_POLICY_DEBOUNCE_MS = 400;
const POLICY_RUNTIME_UI_ID = "safenet-policy-runtime-ui";
const FACT_CHECK_SOURCE_BADGES = ["Wikipedia", "News", "Web", "AI"];

const PLATFORM_STRATEGIES = {
  claude: {
    hostname: ["claude.ai"],
    user: [
      "[data-testid='user-message']",
      "div[data-testid='user-message']",
    ],
    assistant: [
      "[class*='font-claude-response']",
      "[class*='standard-markdown']",
    ],
    assistantExcludeIfInsideUser: [
      "[data-testid='user-message']",
    ],
  },
  chatgpt: {
    hostname: ["chatgpt.com", "chat.openai.com"],
    user: [
      "div[data-message-author-role='user']",
      "main [data-message-author-role='user']",
      "article[data-testid*='conversation-turn'] [data-message-author-role='user']",
      "[data-message-role='user']",
      "[data-user-message-bubble]",
    ],
    assistant: [
      "div[data-message-author-role='assistant']",
      "main [data-message-author-role='assistant']",
      "article[data-testid*='conversation-turn'] [data-message-author-role='assistant']",
      "article[data-testid*='conversation-turn'] .markdown",
      "[data-message-role='assistant'] [data-assistant-markdown-root]",
      "[data-assistant-markdown-root]",
      "[data-dil-response]",
    ],
    turn: "article[data-testid*='conversation-turn']",
    turnAssistantQuery: "[data-message-author-role='assistant'], .markdown, .prose",
  },
  gemini: {
    hostname: ["gemini.google.com"],
    user: [
      "user-query",
      "user-query .query-text",
    ],
    assistant: [
      "model-response",
      "model-response .response-content",
    ],
  },
  perplexity: {
    hostname: ["perplexity.ai"],
    user: [
      "[data-message-bubble='right']",
      "[data-testid='user-query']",
      ".user-query",
    ],
    assistant: [
      ".prose[data-renderer='lm']",
      ".prose",
      "[class*='prose']",
      ".answer-text",
    ],
  },
  generic: {
    hostname: [],
    user: [
      ".user-message",
      "[aria-label*='user message' i]",
      "main [data-message-author-role='user']",
    ],
    assistant: [
      ".assistant-message",
      "[aria-label*='assistant message' i]",
      "main [data-message-author-role='assistant']",
    ],
  },
};

const UI_ARTIFACTS = [
  "copy code",
  "regenerate",
  "continue generating",
  "show more",
  "show less",
  "edit",
  "assistant",
  "user",
];

let overlayShadow = null;
let overlayElements = null;
let currentSnapshot = null;
let currentResult = null;
let currentError = null;
let conversationHistory = [];
let currentHistoryIndex = -1;
let historyAnalysisInFlightIndex = -1;
let collapsed = false;
let dragState = null;
let mutationObserver = null;
let debounceTimer = null;
let lastSignature = "";
let lastAssistantText = "";
let assistantStableSince = Date.now();
let streamingRetryTimer = null;
let runtimeGuardEnabled = false;
let lastAssistantNode = null;
let lastDiagnosticLog = null;  // Track last logged diagnostic to avoid spam
let realtimePolicyModeEnabled = false;
let realtimePolicyBlocked = false;
let realtimePolicyBlockedPolicy = "";
let realtimePolicyLastEvaluation = [];
let realtimePolicyActiveInput = null;
let realtimePolicyDebounceTimer = null;
let realtimePolicyRuntimeUi = null;
let realtimePolicyMaskedPreview = "";
let realtimePolicyShowMaskedPreview = false;
let realtimePolicyLastState = null;

const DEFAULT_REALTIME_POLICIES = [
  {
    name: "PII Sensitive Data",
    category: "pii",
    rules: [
      "[a-zA-Z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}",
      "\\b(?:\\+91[-\\s]?|0)?[6-9]\\d{9}\\b",
      "\\b(?:\\d[ -]*?){13,16}\\b",
      "\\b\\d{4}[ -]?\\d{4}[ -]?\\d{4}\\b",
      "\\b[A-Z]{5}[0-9]{4}[A-Z]{1}\\b",
      "account number",
      "acc no",
      "credit card",
      "debit card",
      "password",
      "api key",
      "token",
      "auth",
      "private key",
      "secret",
    ],
    action: "block",
  },
  {
    name: "Medical Content",
    category: "medical",
    rules: ["patient", "diagnosis", "prescription", "medical record", "PHI"],
    action: "warn",
  },
];

const CHAT_HOST_HINTS = [
  "chatgpt",
  "openai",
  "claude",
  "anthropic",
  "gemini",
  "perplexity",
  "copilot",
  "poe",
];

function isExtensionContextValid() {
  try {
    return Boolean(globalThis.chrome?.runtime?.id);
  } catch {
    return false;
  }
}

function canUseStorageApi() {
  try {
    return Boolean(globalThis.chrome?.storage?.local) && isExtensionContextValid();
  } catch {
    return false;
  }
}

function normalizeWhitespace(text) {
  return String(text || "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripUiArtifacts(text) {
  const lines = normalizeWhitespace(text)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      const lowered = line.toLowerCase();
      return !UI_ARTIFACTS.some((artifact) => lowered === artifact || lowered.startsWith(`${artifact} `));
    });

  return lines.join("\n").trim();
}

function quickCleanText(text) {
  return stripUiArtifacts(String(text || "").replace(/\s+/g, " ").trim());
}

function isChatLikePage() {
  const hostname = String(window.location.hostname || "").toLowerCase();
  if (CHAT_HOST_HINTS.some((hint) => hostname.includes(hint))) {
    return true;
  }

  const hasKnownChatNodes = Boolean(
    document.querySelector("[data-message-author-role]") ||
    document.querySelector("[data-testid='user-message']") ||
    document.querySelector("[data-testid='assistant-message']") ||
    document.querySelector("article[data-testid*='conversation-turn']")
  );

  if (hasKnownChatNodes) {
    return true;
  }

  const bodyText = quickCleanText((document.body?.innerText || "").slice(0, 4000));
  if (!bodyText) {
    return false;
  }

  const conversationalSignals = [
    "assistant",
    "chat",
    "message",
    "prompt",
    "regenerate",
    "continue generating",
  ];

  const hitCount = conversationalSignals.reduce((count, signal) => {
    return count + (bodyText.toLowerCase().includes(signal) ? 1 : 0);
  }, 0);

  return hitCount >= 2;
}

function isVisible(element) {
  if (!element || !(element instanceof HTMLElement)) {
    return false;
  }

  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") {
    return false;
  }

  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getTextContent(element) {
  if (!element) {
    return "";
  }

  // Source tags inside answers (Perplexity "britannica +1" chips, generic citation pills) are not part of the answer.
  const CITATIONS = "[data-pplx-citation], .citation, [data-testid*='citation' i]";
  if (element.querySelector?.(CITATIONS)) {
    const copy = element.cloneNode(true);
    copy.querySelectorAll(CITATIONS).forEach((n) => n.remove());
    copy.querySelectorAll("p, li, div, br, h1, h2, h3, h4, tr").forEach((n) => n.append(" "));
    return quickCleanText(copy.textContent || "");
  }
  const text = "innerText" in element ? element.innerText : element.textContent || "";
  return quickCleanText(text);
}

function getRoleForNode(node) {
  if (!(node instanceof Element)) {
    return null;
  }

  const explicitRole = node.getAttribute("data-message-author-role");
  if (explicitRole === "user" || explicitRole === "assistant") {
    return explicitRole;
  }

  const className = String(node.className || "").toLowerCase();
  if (className.includes("assistant")) {
    return "assistant";
  }
  if (className.includes("user")) {
    return "user";
  }

  const aria = String(node.getAttribute("aria-label") || "").toLowerCase();
  if (aria.includes("assistant")) {
    return "assistant";
  }
  if (aria.includes("user")) {
    return "user";
  }

  return null;
}

function uniqueVisibleNodes(selectors) {
  const seen = new Set();
  const seenText = new Set();
  const nodes = [];
  for (const selector of selectors) {
    document.querySelectorAll(selector).forEach((node) => {
      if (!(node instanceof HTMLElement) || seen.has(node)) {
        return;
      }

      // Filter hidden elements: offsetParent === null means element is display:none or hidden
      if (node.offsetParent === null) {
        return;
      }

      // Additional visibility checks
      const style = window.getComputedStyle(node);
      if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0") {
        return;
      }

      const text = getTextContent(node);
      if (!text) {
        return;
      }

      // Deduplicate by text content to avoid counting the same message multiple times
      // (e.g., due to virtual DOM or animation duplicates)
      if (seenText.has(text)) {
        return;
      }

      seen.add(node);
      seenText.add(text);
      nodes.push(node);
    });
  }
  return nodes;
}

function buildStructuredLists(strategy) {
  const userNodes = uniqueVisibleNodes(strategy.user || []);
  const assistantNodes = uniqueVisibleNodes(strategy.assistant || []);
  return { userNodes, assistantNodes };
}

function byDomOrder(list) {
  return [...list].sort((left, right) => {
    if (left === right) {
      return 0;
    }
    const position = left.compareDocumentPosition(right);
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) {
      return -1;
    }
    if (position & Node.DOCUMENT_POSITION_PRECEDING) {
      return 1;
    }
    return 0;
  });
}

function findPairFromLists(userNodes, assistantNodes) {
  const orderedUsers = byDomOrder(userNodes);
  const orderedAssistants = byDomOrder(assistantNodes);
  const lastUser = orderedUsers[orderedUsers.length - 1] || null;
  const lastAssistant = orderedAssistants[orderedAssistants.length - 1] || null;

  if (!lastUser && !lastAssistant) {
    return { prompt: "", response: "", userNode: null, assistantNode: null };
  }

  if (!lastAssistant) {
    return {
      prompt: getTextContent(lastUser),
      response: "",
      userNode: lastUser,
      assistantNode: null,
    };
  }

  let pairedUser = null;
  for (let index = orderedUsers.length - 1; index >= 0; index -= 1) {
    const candidate = orderedUsers[index];
    const position = candidate.compareDocumentPosition(lastAssistant);
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) {
      pairedUser = candidate;
      break;
    }
  }

  return {
    prompt: getTextContent(pairedUser || lastUser),
    response: getTextContent(lastAssistant),
    userNode: pairedUser || lastUser,
    assistantNode: lastAssistant,
  };
}

function detectByTurnSelector(turnSelector, assistantQuery) {
  if (!turnSelector) {
    return null;
  }

  const turns = [...document.querySelectorAll(turnSelector)].filter((turn) => turn instanceof HTMLElement);
  if (!turns.length) {
    return null;
  }

  const defaultAssistantQuery = "[data-message-author-role='assistant'], [data-testid='assistant-message'], .markdown, .prose";
  const queryToUse = assistantQuery || defaultAssistantQuery;

  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    const userNode = turn.querySelector("[data-message-author-role='user'], [data-testid='user-message']");
    const assistantNode = turn.querySelector(queryToUse);
    const prompt = getTextContent(userNode);
    const response = getTextContent(assistantNode);
    if (prompt || response) {
      return {
        prompt,
        response,
        userNode,
        assistantNode,
      };
    }
  }

  return null;
}

function getFallbackSnapshot() {
  const tail = quickCleanText((document.body?.innerText || "").slice(-2000));
  if (!tail) {
    return null;
  }

  return {
    prompt: "",
    response: tail,
    userNode: null,
    assistantNode: null,
    fallback: true,
  };
}

function extractPerplexitySnapshot() {
  const bubbles = document.querySelectorAll("[data-message-bubble='right']");
  const promptSources = [
    bubbles[bubbles.length - 1] || null,
    document.querySelector("main h1"),
    document.querySelector("h1"),
    document.querySelector("[data-testid='query']"),
    document.querySelector("[data-testid='search-query']"),
    document.querySelector("textarea"),
  ];

  let prompt = "";
  let promptNode = null;

  for (const node of promptSources) {
    if (!node) {
      continue;
    }

    const candidateText = node instanceof HTMLTextAreaElement ? quickCleanText(node.value) : getTextContent(node);
    if (!candidateText) {
      continue;
    }

    prompt = candidateText;
    promptNode = node;
    break;
  }

  if (!prompt) {
    const queryFromUrl = quickCleanText(new URLSearchParams(window.location.search).get("q") || "");
    if (queryFromUrl) {
      prompt = queryFromUrl;
    }
  }

  const answerNodes = byDomOrder(uniqueVisibleNodes([
    ".prose[data-renderer='lm']",
    "[data-testid='answer']",
    "main [data-testid='answer']",
    ".answer-text",
    ".prose",
    "[class*='prose']",
  ]));
  const responseNode = answerNodes[answerNodes.length - 1] || null;
  const response = getTextContent(responseNode);

  return {
    prompt,
    response,
    userNode: promptNode,
    assistantNode: responseNode,
  };
}

function detectPlatform() {
  const hostname = String(window.location.hostname || "").toLowerCase();

  for (const [platformName, strategy] of Object.entries(PLATFORM_STRATEGIES)) {
    if (platformName === "generic") {
      continue;
    }
    if (strategy.hostname && strategy.hostname.some((host) => hostname.includes(host))) {
      return { name: platformName, strategy };
    }
  }

  return { name: "generic", strategy: PLATFORM_STRATEGIES.generic };
}

function buildConversationSnapshot() {
  const { name: platformName, strategy: platformStrategy } = detectPlatform();

  let lists = buildStructuredLists(platformStrategy);

  // Filter assistant nodes if strategy specifies exclusions
  if (platformStrategy.assistantExcludeIfInsideUser && platformStrategy.assistantExcludeIfInsideUser.length > 0) {
    lists.assistantNodes = lists.assistantNodes.filter((node) => {
      for (const excludeSelector of platformStrategy.assistantExcludeIfInsideUser) {
        if (node.closest(excludeSelector)) {
          return false;
        }
      }
      return true;
    });
  }

  const usersTotal = lists.userNodes.length;
  const assistantsTotal = lists.assistantNodes.length;

  const diagnostics = {
    usersFound: usersTotal,
    assistantsFound: assistantsTotal,
    platform: platformName,
  };

  // Add Claude-specific diagnostics
  if (platformName === "claude") {
    diagnostics.claudeSpecific = {
      fontClaudeResponseEls: document.querySelectorAll("[class*='font-claude-response']").length,
      standardMarkdownEls: document.querySelectorAll("[class*='standard-markdown']").length,
      streamingEls: document.querySelectorAll("[data-is-streaming]").length,
    };
  }

  // Only log if counts have changed (to avoid spam)
  const diagnosticKey = JSON.stringify(diagnostics);
  if (diagnosticKey !== lastDiagnosticLog) {
    lastDiagnosticLog = diagnosticKey;
    /* diagnostics: platform detection counts */
  }

  if (usersTotal === 0 && assistantsTotal === 0) {
    const bodyHint = quickCleanText((document.body?.innerText || "").slice(-500));
    void ({
      title: document.title,
      url: window.location.href,
      bodyHint,
    });
  }

  // Try turn-based extraction first if strategy has turn selector
  let byTurn = null;
  if (platformStrategy.turn) {
    byTurn = detectByTurnSelector(platformStrategy.turn, platformStrategy.turnAssistantQuery);
  }

  // Perplexity renders the prompt outside regular chat bubbles (heading/input/query area).
  const byPlatform = platformName === "perplexity" ? extractPerplexitySnapshot() : null;

  // Try list-based extraction
  const byListBased = findPairFromLists(lists.userNodes, lists.assistantNodes);

  // Pick best result: platform-specific > turn-based > list-based > fallback
  const candidate = [byPlatform, byTurn, byListBased].find((item) => item && (item.prompt || item.response)) || { prompt: "", response: "", userNode: null, assistantNode: null };
  const fallback = candidate.prompt || candidate.response ? null : getFallbackSnapshot();
  const selected = (candidate.prompt || candidate.response) ? candidate : fallback || { prompt: "", response: "", userNode: null, assistantNode: null };

  const prompt = quickCleanText(selected.prompt || "");
  const response = quickCleanText(selected.response || "");
  lastAssistantNode = selected.assistantNode || null;

  return {
    prompt,
    response,
    signature: `${prompt}${response}`,
    source: detectSourceName(selected.assistantNode) || detectSourceName(selected.userNode) || (selected.fallback ? "fallback-body-tail" : null),
    detectedAt: Date.now(),
    empty: !prompt && !response,
    usersFound: usersTotal,
    assistantsFound: assistantsTotal,
    platform: platformName,
  };
}

function detectSourceName(node) {
  if (!(node instanceof Element)) {
    return null;
  }

  if (node.closest("[data-message-author-role]")) {
    return "chatgpt-or-compatible";
  }

  if (node.closest("main")) {
    return "llm-chat";
  }

  return null;
}

async function sendMessage(message) {
  // After extension reload/update, old content-script contexts can linger briefly.
  // Guard against calling runtime APIs from an invalidated context.
  if (!globalThis.chrome?.runtime?.id) {
    return {
      ok: false,
      error: {
        code: "CONTEXT_INVALIDATED",
        message: "Extension context invalidated. Reload the tab to reattach VeriL.",
      },
    };
  }

  try {
    const response = await chrome.runtime.sendMessage(message);
    if (response === undefined) {
      return {
        ok: false,
        error: {
          code: "NO_RESPONSE",
          message: "No response received from extension background service worker.",
        },
      };
    }
    return response;
  } catch (error) {
    const messageText = String(error?.message || "");
    if (messageText.toLowerCase().includes("context invalidated")) {
      if (mutationObserver) {
        mutationObserver.disconnect();
        mutationObserver = null;
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (streamingRetryTimer) {
        clearTimeout(streamingRetryTimer);
        streamingRetryTimer = null;
      }

      return {
        ok: false,
        error: {
          code: "CONTEXT_INVALIDATED",
          message: "Extension context invalidated. Reload the page after reloading the extension.",
        },
      };
    }

    return {
      ok: false,
      error: {
        code: "RUNTIME_MESSAGE_FAILED",
        message: messageText || "Failed to message extension background service worker.",
      },
    };
  }
}

const PROMPT_OPTIMIZER_ID = "safenet-prompt-optimizer-root";
const PROMPT_OPTIMIZER_DEBOUNCE_MS = 900;
const PROMPT_OPTIMIZER_IDLE_HIDE_MS = 5000;
const PROMPT_OPTIMIZER_REQUEST_TIMEOUT_MS = 12000;

let promptOptimizerWidget = null;

function normalizePromptInputElement(target) {
  if (!(target instanceof Element)) {
    return null;
  }

  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    return target;
  }

  const contentEditable = target.closest("[contenteditable='true'], [contenteditable='plaintext-only']");
  return contentEditable instanceof HTMLElement ? contentEditable : null;
}

function detectPromptPlatform() {
  const hostname = String(window.location.hostname || "").toLowerCase();
  if (hostname.includes("chatgpt.com") || hostname.includes("chat.openai.com")) {
    return "chatgpt";
  }
  if (hostname.includes("claude.ai")) {
    return "claude";
  }
  if (hostname.includes("gemini.google.com")) {
    return "gemini";
  }
  if (hostname.includes("perplexity.ai")) {
    return "perplexity";
  }
  return "generic";
}

function getPromptInputSelectors(platform) {
  const byPlatform = {
    chatgpt: [
      "#prompt-textarea",
      "textarea[data-id='root']",
      "textarea[placeholder*='Message' i]",
    ],
    claude: [
      "div[contenteditable='true'][role='textbox']",
      "div[contenteditable='true']",
      "textarea",
    ],
    gemini: [
      "textarea",
      "div[contenteditable='true'][role='textbox']",
      "div[contenteditable='true']",
    ],
    perplexity: [
      "textarea",
      "input[type='text']",
      "div[contenteditable='true'][role='textbox']",
    ],
    generic: [
      "textarea",
      "input[type='text']",
      "div[contenteditable='true'][role='textbox']",
      "div[contenteditable='true']",
    ],
  };

  return byPlatform[platform] || byPlatform.generic;
}

function isPromptInputElement(element) {
  const normalized = normalizePromptInputElement(element);
  if (!normalized) {
    return false;
  }

  const platform = detectPromptPlatform();
  const selectors = getPromptInputSelectors(platform);
  if (selectors.some((selector) => normalized.matches(selector))) {
    return true;
  }

  return normalized.matches("textarea, input[type='text'], [contenteditable='true'], [contenteditable='plaintext-only']");
}

function readPromptInputValue(element) {
  const normalized = normalizePromptInputElement(element);
  if (!normalized) {
    return "";
  }

  if (normalized instanceof HTMLTextAreaElement || normalized instanceof HTMLInputElement) {
    return quickCleanText(normalized.value || "");
  }

  return quickCleanText(normalized.innerText || normalized.textContent || "");
}

function loadRealtimePolicyMode() {
  return new Promise((resolve) => {
    if (!canUseStorageApi()) {
      resolve(false);
      return;
    }

    try {
      chrome.storage.local.get([REALTIME_POLICY_MODE_KEY], (stored) => {
        if (chrome.runtime?.lastError) {
          resolve(false);
          return;
        }

        resolve(Boolean(stored?.[REALTIME_POLICY_MODE_KEY]));
      });
    } catch {
      resolve(false);
    }
  });
}

function saveRealtimePolicyMode(value) {
  if (!canUseStorageApi()) {
    return;
  }

  try {
    chrome.storage.local.set({ [REALTIME_POLICY_MODE_KEY]: Boolean(value) }, () => {
      void chrome.runtime?.lastError;
    });
  } catch {
    // Ignore writes when extension context is stale.
  }
}

function loadRealtimePolicies() {
  return new Promise((resolve) => {
    if (!canUseStorageApi()) {
      resolve(DEFAULT_REALTIME_POLICIES);
      return;
    }

    try {
      chrome.storage.local.get([POLICY_STORAGE_KEY], (stored) => {
        if (chrome.runtime?.lastError) {
          resolve(DEFAULT_REALTIME_POLICIES);
          return;
        }

        const candidate = stored?.[POLICY_STORAGE_KEY];
        if (!Array.isArray(candidate) || candidate.length === 0) {
          resolve(DEFAULT_REALTIME_POLICIES);
          return;
        }

        resolve(candidate);
      });
    } catch {
      resolve(DEFAULT_REALTIME_POLICIES);
    }
  });
}

function doesRuleMatch(rule, text) {
  const normalizedRule = String(rule || "").trim();
  if (!normalizedRule) {
    return false;
  }

  try {
    return new RegExp(normalizedRule, "i").test(text);
  } catch {
    return false;
  }
}

function maskSensitiveValue(value, piiType = "") {
  const source = String(value || "");
  const normalizedType = String(piiType || "").toLowerCase();

  if (!source) {
    return "";
  }

  if (normalizedType === "email") {
    const match = source.match(/^([^@]+)@(.+)$/);
    if (!match) {
      return "";
    }
    const local = String(match[1] || "");
    const domain = String(match[2] || "");
    if (!local || !domain) {
      return "";
    }
    return `${local.charAt(0)}***@${domain}`;
  }

  if (normalizedType === "pan") {
    if (/^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(source)) {
      return `*****${source.slice(5)}`;
    }
  }

  const digitsOnly = source.replace(/\D/g, "");
  if (digitsOnly.length < 8) {
    const compact = source.replace(/\s+/g, "");
    const hasAlphaNumeric = /[a-z]/i.test(compact) && /\d/.test(compact);
    if (hasAlphaNumeric && compact.length > 4) {
      return `${"*".repeat(Math.max(0, compact.length - 4))}${compact.slice(-4)}`;
    }
    return "";
  }

  if (normalizedType === "pan") {
    return `*****${source.replace(/\s+/g, "").slice(-5)}`;
  }

  const keepDigits = digitsOnly.slice(-4);
  let revealIndex = 0;
  const totalHidden = Math.max(0, digitsOnly.length - 4);

  return source.replace(/\d/g, () => {
    if (revealIndex < totalHidden) {
      revealIndex += 1;
      return "*";
    }
    const nextChar = keepDigits[revealIndex - totalHidden] || "*";
    revealIndex += 1;
    return nextChar;
  });
}

function genericMask(value) {
  const source = String(value || "");
  if (!source) {
    return "";
  }

  if (source.length <= 4) {
    return source;
  }

  return `${"*".repeat(source.length - 4)}${source.slice(-4)}`;
}

function isMaskedValue(text) {
  const str = String(text || "");
  if (!str) return false;

  const starCount = (str.match(/\*/g) || []).length;
  const digitCount = (str.match(/\d/g) || []).length;

  return (
    starCount >= 3 &&
    starCount > digitCount // more masked than real digits
  );
}

function extractKeywordSensitiveValue(promptText, keyword) {
  const source = String(promptText || "");
  const normalizedKeyword = String(keyword || "").trim().toLowerCase();
  if (!source || !normalizedKeyword) {
    return "";
  }

  const cleanCandidate = (raw) => String(raw || "").replace(/^['"`\s]+|['"`\s]+$/g, "");
  const patterns = {
    "api key": [
      /api\s*key\s*(?:is|=|:)?\s*([A-Za-z0-9._\-]{8,})/i,
      /\b(?:sk|pk|rk|ak)[-_][A-Za-z0-9._\-]{8,}\b/i,
    ],
    password: [
      /password\s*(?:is|=|:)?\s*([^\s,;]{6,})/i,
    ],
    secret: [
      /secret\s*(?:is|=|:)?\s*([^\s,;]{6,})/i,
      /(?:client_secret|api_secret)\s*(?:=|:)\s*([^\s,;]{6,})/i,
    ],
  };

  const selected = patterns[normalizedKeyword] || [];
  for (const pattern of selected) {
    const match = source.match(pattern);
    const candidate = cleanCandidate(match?.[1] || match?.[0] || "");
    if (candidate && candidate.length > 4) {
      return candidate;
    }
  }

  return "";
}

function extractSensitiveValueFromPrompt(promptText, piiType, matchedText) {
  const source = String(promptText || "");
  const normalizedType = String(piiType || "").trim().toLowerCase();
  const normalizedMatched = String(matchedText || "").trim();
  if (!source) {
    return "";
  }

  const cleanCandidate = (raw) => String(raw || "").replace(/^['"`\s]+|['"`\s]+$/g, "");

  if (normalizedMatched && source.toLowerCase().includes(normalizedMatched.toLowerCase()) && normalizedMatched.length > 4) {
    return normalizedMatched;
  }

  const typePatterns = {
    email: [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
    phone: [/\b(?:\+?\d[\d\s-]{9,14}\d)\b/],
    card: [/\b(?:\d[ -]*?){13,16}\b/],
    aadhaar: [/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/],
    pan: [/\b[A-Z]{5}[0-9]{4}[A-Z]\b/i],
    secret: [
      /(?:api[_\s-]*key|token|secret|password|auth(?:orization)?|private[_\s-]*key)\s*(?:is|=|:)?\s*['"`]?([A-Za-z0-9._\-]{8,})['"`]?/i,
      /\b(?:sk|pk|rk|ak)[-_][A-Za-z0-9._\-]{8,}\b/i,
      /(?:client_secret|api_secret)\s*(?:=|:)\s*['"`]?([^\s,;"']{6,})['"`]?/i,
    ],
  };

  const selectedPatterns = typePatterns[normalizedType] || typePatterns.secret;
  for (const pattern of selectedPatterns) {
    const match = source.match(pattern);
    const candidate = cleanCandidate(match?.[1] || match?.[0] || "");
    if (candidate && candidate.length > 4) {
      return candidate;
    }
  }

  return "";
}

function detectRuleWithConfidence(rule, text) {
  const normalizedRule = String(rule || "").trim();
  if (!normalizedRule) {
    return { detected: false, confidence: 0, matchedRule: "", matchedText: "", maskedValue: "", piiType: "" };
  }

  if (isMaskedValue(text)) {
    return {
      detected: false,
      confidence: 0,
      matchedRule: "",
      matchedText: "",
      maskedValue: "",
      piiType: "",
    };
  }

  const safeText = String(text || "").replace(/\b(version\s+\d+(?:\.\d+)+|top\s+\d+|step\s+\d+)\b/gi, " ");
  const normalizedText = safeText.replace(/[\s-]/g, "");
  const digitsCandidates = safeText.match(/\d[\d\s-]{7,}\d/g) || [];
  const hasLongNumericCandidate = /\d{10,}/.test(normalizedText);
  const hasMediumNumericCandidate = /\d{8,}/.test(normalizedText);
  const ruleLooksNumeric = /\\d|\[0-9\]|\{\d+,?\d*\}|\d\{\d+,?\d*\}/.test(normalizedRule);
  const lowerRule = normalizedRule.toLowerCase();
  const isKeywordOnlyMatch = lowerRule === "api key" || lowerRule === "password" || lowerRule === "secret";

  if (isKeywordOnlyMatch && isMaskedValue(text)) {
    return {
      detected: false,
      confidence: 0,
      matchedRule: "",
      matchedText: "",
      maskedValue: "",
      piiType: "",
    };
  }

  const piiType = (() => {
    if (lowerRule.includes("@") || lowerRule.includes("[a-z") || lowerRule.includes("email")) {
      return "email";
    }
    if (lowerRule.includes("+91") || lowerRule.includes("[6-9]") || lowerRule.includes("phone")) {
      return "phone";
    }
    if (lowerRule.includes("[a-z]{5}[0-9]{4}[a-z]{1}") || lowerRule.includes("pan")) {
      return "pan";
    }
    if (lowerRule.includes("\\d{4}[ -]?\\d{4}[ -]?\\d{4}") || lowerRule.includes("aadhaar")) {
      return "aadhaar";
    }
    if (lowerRule.includes("(?:\\d[ -]*?){13,16}") || lowerRule.includes("credit card") || lowerRule.includes("debit card") || lowerRule.includes("card")) {
      return "card";
    }
    if (lowerRule.includes("api key") || lowerRule.includes("secret") || lowerRule.includes("token") || lowerRule.includes("auth") || lowerRule.includes("private key") || lowerRule.includes("password")) {
      return "secret";
    }
    return ruleLooksNumeric ? "card" : "secret";
  })();

  let regexMatch = null;
  try {
    const match = safeText.match(new RegExp(normalizedRule, "i"));
    regexMatch = match?.[0] || null;
  } catch {
    regexMatch = null;
  }

  if (isMaskedValue(regexMatch)) {
    return {
      detected: false,
      confidence: 0,
      matchedRule: "",
      matchedText: "",
      maskedValue: "",
      piiType: "",
    };
  }

  if (isKeywordOnlyMatch && isMaskedValue(regexMatch || text)) {
    return {
      detected: false,
      confidence: 0,
      matchedRule: "",
      matchedText: "",
      maskedValue: "",
      piiType: "",
    };
  }

  const keywordDetected = safeText.toLowerCase().includes(normalizedRule.toLowerCase());
  const keywordAndNumber = keywordDetected && hasMediumNumericCandidate;

  if (piiType === "email" && regexMatch) {
    return {
      detected: true,
      confidence: 0.8,
      matchedRule: normalizedRule,
      matchedText: regexMatch,
      maskedValue: maskSensitiveValue(regexMatch, "email"),
      piiType: "email",
    };
  }

  if (piiType === "phone" && regexMatch) {
    const phoneDigits = String(regexMatch).replace(/\D/g, "").length;
    if (phoneDigits >= 10) {
      return {
        detected: true,
        confidence: 0.8,
        matchedRule: normalizedRule,
        matchedText: regexMatch,
        maskedValue: maskSensitiveValue(regexMatch, "phone"),
        piiType: "phone",
      };
    }
    return { detected: false, confidence: 0, matchedRule: "", matchedText: "", maskedValue: "", piiType: "" };
  }

  if (piiType === "pan" && regexMatch) {
    return {
      detected: true,
      confidence: 0.92,
      matchedRule: normalizedRule,
      matchedText: regexMatch,
      maskedValue: maskSensitiveValue(regexMatch, "pan"),
      piiType: "pan",
    };
  }

  if (piiType === "aadhaar" && regexMatch) {
    const aadhaarDigits = String(regexMatch).replace(/\D/g, "").length;
    if (aadhaarDigits >= 12) {
      return {
        detected: true,
        confidence: 0.92,
        matchedRule: normalizedRule,
        matchedText: regexMatch,
        maskedValue: maskSensitiveValue(regexMatch, "aadhaar"),
        piiType: "aadhaar",
      };
    }
    return { detected: false, confidence: 0, matchedRule: "", matchedText: "", maskedValue: "", piiType: "" };
  }

  if (ruleLooksNumeric || piiType === "card") {
    const numericMatchDigits = String(regexMatch || "").replace(/\D/g, "").length;
    if (regexMatch && numericMatchDigits >= 13) {
      const confidence = keywordDetected ? 0.95 : 0.9;
      return {
        detected: true,
        confidence,
        matchedRule: normalizedRule,
        matchedText: regexMatch,
        maskedValue: maskSensitiveValue(regexMatch, "card"),
        piiType: "card",
      };
    }

    if (keywordAndNumber && hasLongNumericCandidate) {
      const candidate = digitsCandidates.find((item) => item.replace(/\D/g, "").length >= 10) || "";
      return {
        detected: true,
        confidence: 0.65,
        matchedRule: normalizedRule,
        matchedText: candidate,
        maskedValue: maskSensitiveValue(candidate, "card"),
        piiType: "card",
      };
    }

    return { detected: false, confidence: 0, matchedRule: "", matchedText: "", maskedValue: "", piiType: "" };
  }

  if (keywordAndNumber) {
    const candidate = digitsCandidates.find((item) => item.replace(/\D/g, "").length >= 8) || "";
    return {
      detected: true,
      confidence: 0.65,
      matchedRule: normalizedRule,
      matchedText: candidate || normalizedRule,
      maskedValue: maskSensitiveValue(candidate, piiType),
      piiType,
    };
  }

  if (keywordDetected) {
    const matchedText = normalizedRule;
    const maskedValue = maskSensitiveValue(matchedText, piiType);
    return {
      detected: true,
      confidence: 0.35,
      matchedRule: normalizedRule,
      matchedText,
      maskedValue,
      piiType,
    };
  }

  return { detected: false, confidence: 0, matchedRule: "", matchedText: "", maskedValue: "", piiType: "" };
}

function evaluateRealtimePolicies(promptText, policies) {
  const text = String(promptText || "");

  if (isMaskedValue(text)) {
    return (policies || []).map((policy) => ({
      name: String(policy?.name || "Unnamed policy"),
      action: String(policy?.action || "flag").toLowerCase(),
      detected: false,
      confidence: 0,
      matchedRule: "",
      matchedText: "",
      piiType: "",
      maskedValue: "",
      reason: "No rule matched",
    }));
  }

  const evaluation = [];

  for (const policy of policies || []) {
    const rawRules = Array.isArray(policy?.rules) ? policy.rules : [];
    const normalizedRules = rawRules
      .map((entry) => (typeof entry === "string" ? entry : entry?.pattern))
      .filter(Boolean);

    const detections = normalizedRules
      .map((rule) => detectRuleWithConfidence(rule, text))
      .filter((result) => result.detected)
      .sort((left, right) => right.confidence - left.confidence);
    const topDetection = detections[0] || null;

    if (topDetection && isMaskedValue(topDetection.matchedText)) {
      evaluation.push({
        name: String(policy?.name || "Unnamed policy"),
        action: "allow",
        detected: false,
        confidence: 0,
        matchedRule: "",
        matchedText: "",
        piiType: "",
        maskedValue: "",
        reason: "Already masked -> safe",
      });
      continue;
    }

    evaluation.push({
      name: String(policy?.name || "Unnamed policy"),
      action: String(policy?.action || "flag").toLowerCase(),
      detected: Boolean(topDetection),
      confidence: Number(topDetection?.confidence || 0),
      matchedRule: String(topDetection?.matchedRule || ""),
      matchedText: String(topDetection?.matchedText || ""),
      piiType: String(topDetection?.piiType || ""),
      maskedValue: String(topDetection?.maskedValue || ""),
      reason: topDetection ? `Matched rule: ${topDetection.matchedRule}` : "No rule matched",
    });

    if (topDetection && !topDetection.maskedValue && topDetection.matchedText) {
      evaluation[evaluation.length - 1].maskedValue = maskSensitiveValue(topDetection.matchedText, topDetection.piiType);
    }
  }

  return evaluation;
}

function optimizePromptText(rawPrompt) {
  const prompt = quickCleanText(rawPrompt || "");
  if (!prompt) {
    return "";
  }

  const words = prompt.split(/\s+/).filter(Boolean);
  const looksQuestion = /\?$/.test(prompt);

  if (words.length <= 3) {
    return `Explain ${prompt.replace(/\?+$/, "")} clearly with key details, practical examples, and concise next steps.`;
  }

  if (!looksQuestion && words.length < 12) {
    return `${prompt}. Include clear context, constraints, and expected output format.`;
  }

  return prompt;
}

async function rewritePromptWithLLM(rawPrompt) {
  const prompt = quickCleanText(rawPrompt || "");
  if (!prompt) {
    return "";
  }

  const optimizationResponse = await sendMessage({
    type: "VERIL_OPTIMIZE_PROMPT",
    prompt,
    timeoutMs: PROMPT_OPTIMIZER_REQUEST_TIMEOUT_MS,
  });

  if (optimizationResponse?.ok) {
    const optimized = quickCleanText(optimizationResponse.optimizedPrompt || "");
    if (optimized) {
      return optimized;
    }
  }

  // If optimization service is unavailable, preserve user intent without noisy templates.
  return optimizePromptText(prompt);
}
