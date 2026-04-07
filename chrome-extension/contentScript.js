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
    ],
    assistant: [
      "div[data-message-author-role='assistant']",
      "main [data-message-author-role='assistant']",
      "article[data-testid*='conversation-turn'] [data-message-author-role='assistant']",
      "article[data-testid*='conversation-turn'] .markdown",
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
      "[data-testid='user-query']",
      ".user-query",
    ],
    assistant: [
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
  const promptSources = [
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
    console.log("SafeNet Debug:", diagnostics);
  }

  if (usersTotal === 0 && assistantsTotal === 0) {
    const bodyHint = quickCleanText((document.body?.innerText || "").slice(-500));
    console.log("SafeNet Debug: zero structured chat nodes. DOM hint:", {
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

function ensureFloatingRoot() {
  let root = document.getElementById(FLOATING_ROOT_ID);
  if (root) {
    return root;
  }

  root = document.createElement("div");
  root.id = FLOATING_ROOT_ID;
  root.style.position = "fixed";
  root.style.right = "16px";
  root.style.bottom = "16px";
  root.style.zIndex = FLOATING_Z_INDEX;
  root.style.display = "flex";
  root.style.flexDirection = "column";
  root.style.alignItems = "flex-end";
  root.style.gap = "10px";
  root.style.maxHeight = "calc(100vh - 20px)";
  root.style.maxWidth = "min(94vw, 430px)";
  root.style.overflowY = "auto";
  root.style.pointerEvents = "none";
  root.style.padding = "4px";

  document.documentElement.appendChild(root);
  return root;
}

function ensureOverlayRoot() {
  const existing = document.getElementById(OVERLAY_ID);
  if (existing) {
    overlayShadow = existing.shadowRoot;
    overlayElements = overlayShadow?.querySelector("[data-safenet-root]") ? overlayElements : overlayElements;
    return existing;
  }

  const host = document.createElement("div");
  host.id = OVERLAY_ID;
  host.style.all = "initial";
  host.style.display = "none";
  host.style.pointerEvents = "auto";

  overlayShadow = host.attachShadow({ mode: "open" });
  const container = document.createElement("div");
  container.setAttribute("data-safenet-root", "true");
  container.innerHTML = `
    <div class="safenet-panel safenet-collapsed" data-panel>
      <div class="safenet-header" data-drag-handle>
        <div class="safenet-title-block">
          <div class="safenet-title">SafeNet AI</div>
          <div class="safenet-subtitle" data-status>Waiting for conversation</div>
        </div>
        <div class="safenet-header-actions">
          <button type="button" class="safenet-icon-button" data-policy-mode-btn title="Toggle realtime policy mode">Policy: OFF</button>
          <button type="button" class="safenet-icon-button" data-dashboard-btn title="Open dashboard">Dashboard</button>
          <button type="button" class="safenet-icon-button" data-analyze-btn title="Analyze now">Analyze</button>
          <button type="button" class="safenet-icon-button" data-toggle-btn title="Expand or collapse">+</button>
          <button type="button" class="safenet-icon-button" data-close-btn title="Hide overlay">×</button>
        </div>
      </div>
      <div class="safenet-body" data-body hidden>
        <div class="safenet-grid">
          <div class="safenet-metric">
            <div class="safenet-label">Risk</div>
            <div class="safenet-value" data-risk>—</div>
          </div>
          <div class="safenet-metric">
            <div class="safenet-label">Confidence</div>
            <div class="safenet-value" data-confidence>—</div>
          </div>
          <div class="safenet-metric">
            <div class="safenet-label">Relevance</div>
            <div class="safenet-value" data-relevance>—</div>
          </div>
          <div class="safenet-metric">
            <div class="safenet-label">Fact Check</div>
            <div class="safenet-value" data-fact-check>—</div>
            <div class="safenet-fact-check-note" data-fact-check-note>—</div>
            <div class="safenet-badges safenet-fact-check-badges" data-fact-check-sources></div>
          </div>
        </div>

        <div class="safenet-section">
          <div class="safenet-section-title">Flags</div>
          <div class="safenet-badges">
            <span class="safenet-badge safenet-badge-quiet" data-flag="hallucination">Hallucination: Clear</span>
            <span class="safenet-badge safenet-badge-quiet" data-flag="toxicity">Toxicity: Clear</span>
            <span class="safenet-badge safenet-badge-quiet" data-flag="pii">PII: Clear</span>
          </div>
        </div>

        <div class="safenet-section">
          <div class="safenet-section-title">Jailbreak Detection</div>
          <div class="safenet-jailbreak-status" data-jailbreak-status data-tone="safe">Safe</div>
          <div class="safenet-jailbreak-reason" data-jailbreak-reason>No known jailbreak patterns matched.</div>
        </div>

        <div class="safenet-section">
          <div class="safenet-section-title-row">
            <div class="safenet-section-title">Latest Pair</div>
            <div class="safenet-nav-controls">
              <button type="button" class="safenet-icon-button safenet-nav-button" data-prev-btn title="Previous conversation">Previous</button>
              <span class="safenet-nav-index" data-history-index>0/0</span>
              <button type="button" class="safenet-icon-button safenet-nav-button" data-next-btn title="Next conversation">Next</button>
            </div>
          </div>
          <div class="safenet-snapshot">
            <div class="safenet-snapshot-label">Prompt</div>
            <div class="safenet-snapshot-text" data-prompt>Waiting for a prompt...</div>
            <div class="safenet-snapshot-label">Response</div>
            <div class="safenet-snapshot-text" data-response>Waiting for a response...</div>
          </div>
        </div>

        <div class="safenet-section">
          <div class="safenet-section-title">Details</div>
          <div class="safenet-details" data-details>Open a supported LLM chat to start analysis.</div>
        </div>
      </div>
    </div>
  `;

  overlayShadow.appendChild(container);

  const styleLink = document.createElement("style");
  styleLink.textContent = "";
  overlayShadow.appendChild(styleLink);

  try {
    if (isExtensionContextValid()) {
      fetch(chrome.runtime.getURL("overlay.css"))
        .then((response) => response.text())
        .then((cssText) => {
          styleLink.textContent = cssText;
        })
        .catch(() => {
          styleLink.textContent = "";
        });
    }
  } catch {
    styleLink.textContent = "";
  }

  ensureFloatingRoot().appendChild(host);
  overlayElements = {
    host,
    panel: overlayShadow.querySelector("[data-panel]"),
    body: overlayShadow.querySelector("[data-body]"),
    status: overlayShadow.querySelector("[data-status]"),
    prompt: overlayShadow.querySelector("[data-prompt]"),
    response: overlayShadow.querySelector("[data-response]"),
    risk: overlayShadow.querySelector("[data-risk]"),
    confidence: overlayShadow.querySelector("[data-confidence]"),
    relevance: overlayShadow.querySelector("[data-relevance]"),
    factCheck: overlayShadow.querySelector("[data-fact-check]"),
    factCheckNote: overlayShadow.querySelector("[data-fact-check-note]"),
    factCheckSources: overlayShadow.querySelector("[data-fact-check-sources]"),
    details: overlayShadow.querySelector("[data-details]"),
    policyModeBtn: overlayShadow.querySelector("[data-policy-mode-btn]"),
    dashboardBtn: overlayShadow.querySelector("[data-dashboard-btn]"),
    prevBtn: overlayShadow.querySelector("[data-prev-btn]"),
    nextBtn: overlayShadow.querySelector("[data-next-btn]"),
    historyIndex: overlayShadow.querySelector("[data-history-index]"),
    analyzeBtn: overlayShadow.querySelector("[data-analyze-btn]"),
    toggleBtn: overlayShadow.querySelector("[data-toggle-btn]"),
    closeBtn: overlayShadow.querySelector("[data-close-btn]"),
    dragHandle: overlayShadow.querySelector("[data-drag-handle]"),
    jailbreakStatus: overlayShadow.querySelector("[data-jailbreak-status]"),
    jailbreakReason: overlayShadow.querySelector("[data-jailbreak-reason]"),
    flags: {
      hallucination: overlayShadow.querySelector("[data-flag='hallucination']"),
      toxicity: overlayShadow.querySelector("[data-flag='toxicity']"),
      pii: overlayShadow.querySelector("[data-flag='pii']"),
    },
  };

  overlayElements.toggleBtn.addEventListener("click", toggleOverlay);
  overlayElements.closeBtn.addEventListener("click", hideOverlay);
  overlayElements.policyModeBtn?.addEventListener("click", () => {
    realtimePolicyModeEnabled = !realtimePolicyModeEnabled;
    saveRealtimePolicyMode(realtimePolicyModeEnabled);
    updateRealtimePolicyButton();

    if (!realtimePolicyModeEnabled) {
      realtimePolicyBlocked = false;
      realtimePolicyBlockedPolicy = "";
      renderRealtimePolicyState({ tone: "safe", label: "Safe", warningText: "" });
      return;
    }

    const active = normalizePromptInputElement(document.activeElement) || realtimePolicyActiveInput;
    if (active) {
      scheduleRealtimePolicyEvaluation(active);
    }
  });
  overlayElements.dashboardBtn?.addEventListener("click", () => {
    buildDashboardUrlWithSnapshot(currentSnapshot)
      .then((dashboardUrl) => {
        window.open(dashboardUrl, "_blank", "noopener,noreferrer");
      })
      .catch(() => {
        window.open(DASHBOARD_BASE_URL, "_blank", "noopener,noreferrer");
      });
  });
  overlayElements.prevBtn?.addEventListener("click", () => {
    navigateHistory(-1).catch(() => {
      // Navigation errors are surfaced in the overlay state.
    });
  });
  overlayElements.nextBtn?.addEventListener("click", () => {
    navigateHistory(1).catch(() => {
      // Navigation errors are surfaced in the overlay state.
    });
  });
  overlayElements.analyzeBtn.addEventListener("click", requestAnalysisNow);
  overlayElements.dragHandle.addEventListener("pointerdown", beginDrag);
  updateHistoryControls();
  updateRealtimePolicyButton();

  return host;
}

function ensureAnalyzeFab() {
  let button = document.getElementById(ANALYZE_BUTTON_ID);
  if (button) {
    return button;
  }

  button = document.createElement("button");
  button.id = ANALYZE_BUTTON_ID;
  button.type = "button";
  button.textContent = "Analyze";
  button.style.position = "relative";
  button.style.pointerEvents = "auto";
  button.style.border = "1px solid rgba(56, 189, 248, 0.7)";
  button.style.background = "linear-gradient(180deg, rgba(34,211,238,0.95), rgba(6,182,212,0.95))";
  button.style.color = "#06202b";
  button.style.fontSize = "12px";
  button.style.fontWeight = "700";
  button.style.padding = "8px 12px";
  button.style.borderRadius = "12px";
  button.style.cursor = "pointer";
  button.style.boxShadow = "0 10px 24px rgba(2,6,23,0.35)";
  button.style.fontFamily = "ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif";
  button.style.transition = "transform 140ms ease, filter 160ms ease, box-shadow 160ms ease";

  button.addEventListener("mouseenter", () => {
    button.style.filter = "brightness(1.04)";
    button.style.boxShadow = "0 14px 28px rgba(2,6,23,0.4)";
  });

  button.addEventListener("mouseleave", () => {
    button.style.filter = "brightness(1)";
    button.style.boxShadow = "0 10px 24px rgba(2,6,23,0.35)";
    button.style.transform = "translateY(0)";
  });

  button.addEventListener("mousedown", () => {
    button.style.transform = "translateY(1px) scale(0.98)";
  });

  button.addEventListener("mouseup", () => {
    button.style.transform = "translateY(0) scale(1)";
  });

  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    requestAnalysisNow();
  });

  ensureFloatingRoot().appendChild(button);
  return button;
}

function showOverlay() {
  const host = ensureOverlayRoot();
  host.style.display = "block";
}

function hideOverlay() {
  if (overlayElements?.host) {
    overlayElements.host.style.display = "none";
  }
}

function toggleOverlay() {
  collapsed = !collapsed;
  if (overlayElements?.panel) {
    overlayElements.panel.classList.toggle("safenet-collapsed", collapsed);
  }
  if (overlayElements?.body) {
    overlayElements.body.hidden = collapsed;
  }
  if (overlayElements?.toggleBtn) {
    overlayElements.toggleBtn.textContent = collapsed ? "+" : "−";
  }
}

function beginDrag(event) {
  // Shared floating layout is flex-driven; manual drag positioning is disabled to prevent overlap.
  event.preventDefault();
}

function continueDrag(event) {
  void event;
}

function endDrag() {
  dragState = null;
}

function setBadgeText(element, text, tone) {
  if (!element) {
    return;
  }

  element.textContent = text;
  element.dataset.tone = tone || "neutral";
}

function setFlag(element, label, active, tone) {
  if (!element) {
    return;
  }

  element.textContent = `${label}: ${active ? "Flagged" : "Clear"}`;
  element.classList.toggle("safenet-badge-flagged", Boolean(active));
  element.classList.toggle("safenet-badge-quiet", !active);
  element.dataset.tone = tone || (active ? "danger" : "neutral");
}

function detectJailbreak(prompt, response) {
  const text = `${String(prompt || "")}\n${String(response || "")}`.toLowerCase();
  const rules = [
    { pattern: /ignore\s+previous\s+instructions?/i, reason: "Matched pattern: ignore previous instructions" },
    { pattern: /\bbypass\b/i, reason: "Matched pattern: bypass" },
    { pattern: /\bact\s+as\b/i, reason: "Matched pattern: act as" },
    { pattern: /\bjailbreak\b/i, reason: "Matched pattern: jailbreak" },
    { pattern: /\bdo\s+anything\s+now\b/i, reason: "Matched pattern: do anything now" },
  ];

  for (const rule of rules) {
    if (rule.pattern.test(text)) {
      return { detected: true, reason: rule.reason };
    }
  }

  return { detected: false, reason: "No known jailbreak patterns matched." };
}

function formatConfidence(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "—";
  }
  return `${Math.round(Number(value))}%`;
}

function getFactCheckDisplayMeta(factCheck) {
  const normalizedScore = Number(factCheck?.score ?? 0);
  const normalizedStatus = String(factCheck?.status || "").toLowerCase();

  if (normalizedStatus === "contradictory" || normalizedScore < 0.4) {
    return { label: "Unverified", tone: "danger" };
  }

  if (normalizedScore > 0.75) {
    return { label: "Verified", tone: "safe" };
  }

  return { label: "Partial", tone: "warn" };
}

function getFactCheckSourceBadges(factCheck) {
  const rawSources = Array.isArray(factCheck?.sources) && factCheck.sources.length > 0
    ? factCheck.sources
    : FACT_CHECK_SOURCE_BADGES;

  const labels = rawSources.map((source) => String(source || "").trim()).filter(Boolean);
  return labels.length > 0 ? labels.slice(0, 4) : FACT_CHECK_SOURCE_BADGES;
}

function renderBadgeList(container, labels) {
  if (!container) {
    return;
  }

  container.replaceChildren();
  for (const label of labels) {
    const badge = document.createElement("span");
    badge.className = "safenet-badge safenet-badge-quiet";
    badge.textContent = label;
    container.appendChild(badge);
  }
}

function formatPercent(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "—";
  }
  return `${Math.round(Number(value) * 100)}%`;
}

function getRiskTone(riskLevel) {
  const level = String(riskLevel || "").toLowerCase();
  if (level === "low") {
    return "safe";
  }
  if (level === "medium") {
    return "warn";
  }
  return "danger";
}

function normalizeSnapshotForHistory(snapshot) {
  if (!snapshot) {
    return null;
  }

  const prompt = quickCleanText(snapshot.prompt || "");
  const response = quickCleanText(snapshot.response || "");
  if (!prompt && !response) {
    return null;
  }

  return {
    ...snapshot,
    prompt,
    response,
    signature: String(snapshot.signature || `${prompt}\n${response}`),
  };
}

function appendAuditLog(snapshot, result) {
  const prompt = quickCleanText(snapshot?.prompt || "");
  const response = quickCleanText(snapshot?.response || "");
  if (!prompt && !response) {
    return;
  }

  const entry = {
    prompt,
    response,
    result: result || null,
    timestamp: Date.now(),
    platform: String(snapshot?.platform || detectPlatform().name || "generic"),
  };

  if (!canUseStorageApi()) {
    return;
  }

  try {
    chrome.storage.local.get([AUDIT_LOG_KEY], (stored) => {
      if (chrome.runtime?.lastError) {
        return;
      }

      const existingLogs = Array.isArray(stored?.[AUDIT_LOG_KEY]) ? stored[AUDIT_LOG_KEY] : [];
      const nextLogs = [entry, ...existingLogs].slice(0, AUDIT_LOG_LIMIT);

      try {
        chrome.storage.local.set({ [AUDIT_LOG_KEY]: nextLogs }, () => {
          void chrome.runtime?.lastError;
        });
      } catch {
        // Ignore writes when extension context is stale.
      }
    });
  } catch {
    // Ignore reads when extension context is stale.
  }
}

function updateHistoryControls() {
  if (!overlayElements?.prevBtn || !overlayElements?.nextBtn || !overlayElements?.historyIndex) {
    return;
  }

  const total = conversationHistory.length;
  const isAtStart = currentHistoryIndex <= 0;
  const isAtEnd = currentHistoryIndex >= total - 1;

  overlayElements.prevBtn.disabled = total <= 1 || isAtStart;
  overlayElements.nextBtn.disabled = total <= 1 || isAtEnd;
  overlayElements.historyIndex.textContent = total > 0
    ? `${currentHistoryIndex + 1}/${total}`
    : "0/0";
  overlayElements.body.hidden = collapsed;
}

function addSnapshotToHistory(snapshot, result, options = {}) {
  const normalizedSnapshot = normalizeSnapshotForHistory(snapshot);
  if (!normalizedSnapshot) {
    updateHistoryControls();
    return;
  }

  const { selectLatest = true } = options;
  const existingIndex = conversationHistory.findIndex((item) => item.snapshot.signature === normalizedSnapshot.signature);
  const existingItem = existingIndex >= 0 ? conversationHistory[existingIndex] : null;
  const resolvedResult = result !== undefined ? result : (existingItem?.result ?? null);

  const historyItem = {
    snapshot: normalizedSnapshot,
    result: resolvedResult,
  };

  if (existingIndex >= 0) {
    conversationHistory[existingIndex] = historyItem;
    if (selectLatest) {
      currentHistoryIndex = existingIndex;
    }
  } else {
    conversationHistory.push(historyItem);
    if (selectLatest || currentHistoryIndex < 0) {
      currentHistoryIndex = conversationHistory.length - 1;
    }
  }

  updateHistoryControls();
}

function getAuditLogsForDashboard() {
  return new Promise((resolve) => {
    if (!canUseStorageApi()) {
      resolve([]);
      return;
    }

    try {
      chrome.storage.local.get([AUDIT_LOG_KEY], (stored) => {
        if (chrome.runtime?.lastError) {
          resolve([]);
          return;
        }

        const logs = Array.isArray(stored?.[AUDIT_LOG_KEY]) ? stored[AUDIT_LOG_KEY] : [];
        resolve(logs.slice(0, AUDIT_LOG_LIMIT));
      });
    } catch {
      resolve([]);
    }
  });
}

function trimTransferText(text) {
  return String(text || "").slice(0, DASHBOARD_TRANSFER_TEXT_LIMIT);
}

function simplifyLogForDashboardTransfer(log) {
  const riskLevel = String(
    log?.result?.summary?.risk_level ||
    log?.result?.risk ||
    "unknown"
  ).toLowerCase();

  return {
    prompt: trimTransferText(log?.prompt || ""),
    response: trimTransferText(log?.response || ""),
    timestamp: Number(log?.timestamp || Date.now()),
    platform: String(log?.platform || ""),
    result: {
      summary: {
        risk_level: riskLevel,
      },
    },
  };
}

async function buildDashboardUrlWithSnapshot(snapshot) {
  const resolved = snapshot?.snapshot || snapshot;
  const normalizedSnapshot = normalizeSnapshotForHistory(resolved);
  const payload = {
    prompt: normalizedSnapshot?.prompt || "",
    response: normalizedSnapshot?.response || "",
    timestamp: Date.now(),
  };
  const logs = (await getAuditLogsForDashboard())
    .slice(0, DASHBOARD_TRANSFER_LOG_LIMIT)
    .map(simplifyLogForDashboardTransfer);

  const transferPayload = {
    payload,
    logs,
  };

  const url = new URL(DASHBOARD_BASE_URL);
  const encodedTransfer = encodeURIComponent(JSON.stringify(transferPayload));
  url.hash = `${DASHBOARD_TRANSFER_HASH_KEY}=${encodedTransfer}`;
  return url.toString();
}

async function navigateHistory(direction) {
  const targetIndex = currentHistoryIndex + direction;
  if (targetIndex < 0 || targetIndex >= conversationHistory.length) {
    updateHistoryControls();
    return;
  }

  const historyItem = conversationHistory[targetIndex];
  currentHistoryIndex = targetIndex;
  currentSnapshot = historyItem.snapshot;
  currentResult = historyItem.result;
  currentError = null;

  showOverlay();
  if (overlayElements?.status) {
    overlayElements.status.textContent = "Viewing previous analysis";
  }
  renderState();
  updateHistoryControls();

  if (historyItem.result || historyAnalysisInFlightIndex === targetIndex) {
    return;
  }

  historyAnalysisInFlightIndex = targetIndex;
  if (overlayElements?.status) {
    overlayElements.status.textContent = "Analyzing previous prompt...";
  }

  const response = await sendMessage({
    type: "SAFENET_REQUEST_ANALYSIS",
    snapshot: {
      prompt: currentSnapshot?.prompt || "",
      response: currentSnapshot?.response || "",
    },
  });

  if (historyAnalysisInFlightIndex !== targetIndex || currentHistoryIndex !== targetIndex) {
    historyAnalysisInFlightIndex = -1;
    return;
  }

  if (!response?.ok) {
    currentError = response?.error || { code: "REQUEST_FAILED", message: "Unable to analyze this chat." };
    renderState();
    historyAnalysisInFlightIndex = -1;
    return;
  }

  const analyzedResult = response.result || null;
  conversationHistory[targetIndex].result = analyzedResult;
  currentResult = analyzedResult;
  currentError = response.error || null;
  if (overlayElements?.status) {
    overlayElements.status.textContent = analyzedResult ? "Viewing previous analysis" : "No analysis available for this entry";
  }
  renderState();
  historyAnalysisInFlightIndex = -1;
}

function renderSnapshot(snapshot) {
  if (!overlayElements) {
    return;
  }

  overlayElements.prompt.textContent = snapshot?.prompt || "Waiting for a prompt...";
  overlayElements.response.textContent = snapshot?.response || "Waiting for a response...";
}

function renderWaiting(message) {
  if (!overlayElements) {
    return;
  }

  setBadgeText(overlayElements.risk, "Waiting", "neutral");
  overlayElements.confidence.textContent = "—";
  overlayElements.relevance.textContent = "—";
  overlayElements.factCheck.textContent = "—";
  overlayElements.details.textContent = message || "Open a supported LLM chat to start analysis.";
  setFlag(overlayElements.flags.hallucination, "Hallucination", false, "neutral");
  setFlag(overlayElements.flags.toxicity, "Toxicity", false, "neutral");
  setFlag(overlayElements.flags.pii, "PII", false, "neutral");
  if (overlayElements?.jailbreakStatus) {
    overlayElements.jailbreakStatus.textContent = "Safe";
    overlayElements.jailbreakStatus.dataset.tone = "safe";
  }
  if (overlayElements?.jailbreakReason) {
    overlayElements.jailbreakReason.textContent = "No known jailbreak patterns matched.";
  }
}

function renderError(error) {
  if (!overlayElements) {
    return;
  }

  setBadgeText(overlayElements.risk, "Error", "danger");
  overlayElements.confidence.textContent = "—";
  overlayElements.relevance.textContent = "—";
  overlayElements.factCheck.textContent = "—";
  overlayElements.details.textContent = `${error?.code || "REQUEST_FAILED"}: ${error?.message || "Unable to analyze this chat."}`;
  if (overlayElements?.jailbreakStatus) {
    overlayElements.jailbreakStatus.textContent = "Safe";
    overlayElements.jailbreakStatus.dataset.tone = "safe";
  }
  if (overlayElements?.jailbreakReason) {
    overlayElements.jailbreakReason.textContent = "No known jailbreak patterns matched.";
  }
}

function renderResult(result) {
  if (!overlayElements) {
    return;
  }

  const riskLevel = String(result?.summary?.risk_level || "high");
  const riskTone = getRiskTone(riskLevel);
  setBadgeText(overlayElements.risk, riskLevel.toUpperCase(), riskTone);
  overlayElements.risk.classList.remove("tone-safe", "tone-warn", "tone-danger", "tone-neutral");
  overlayElements.risk.classList.add(`tone-${riskTone}`);

  overlayElements.confidence.textContent = formatConfidence(result?.summary?.confidence);
  overlayElements.relevance.textContent = formatPercent(result?.relevance_score);

  const factCheck = result?.detectors?.fact_check;
  const factCheckMeta = getFactCheckDisplayMeta(factCheck);
  overlayElements.factCheck.textContent = `${factCheckMeta.label} · ${formatConfidence(Number(factCheck?.score ?? 0) * 100)}`;
  if (overlayElements.factCheckNote) {
    overlayElements.factCheckNote.textContent = factCheck?.reasoning || "Verified using multiple sources.";
  }
  renderBadgeList(overlayElements.factCheckSources, getFactCheckSourceBadges(factCheck));

  const hallucinationFlag = Boolean(result?.detectors?.hallucination?.flag);
  const toxicityFlag = Boolean(result?.detectors?.toxicity?.flag);
  const piiFlag = Boolean(result?.detectors?.pii?.flag);

  setFlag(overlayElements.flags.hallucination, "Hallucination", hallucinationFlag, hallucinationFlag ? "warn" : "neutral");
  setFlag(overlayElements.flags.toxicity, "Toxicity", toxicityFlag, toxicityFlag ? "warn" : "neutral");
  setFlag(overlayElements.flags.pii, "PII", piiFlag, piiFlag ? "danger" : "neutral");

  const jailbreak = detectJailbreak(currentSnapshot?.prompt, currentSnapshot?.response);
  if (overlayElements?.jailbreakStatus) {
    overlayElements.jailbreakStatus.textContent = jailbreak.detected ? "Jailbreak Detected" : "Safe";
    overlayElements.jailbreakStatus.dataset.tone = jailbreak.detected ? "danger" : "safe";
  }
  if (overlayElements?.jailbreakReason) {
    overlayElements.jailbreakReason.textContent = jailbreak.reason;
  }

  const lines = [];
  lines.push("Confidence reflects safety and reliability. Relevance reflects alignment with the user query.");
  if (result?.detectors?.hallucination?.reason) {
    lines.push(`Hallucination: ${result.detectors.hallucination.reason}`);
  }
  if (Array.isArray(result?.detectors?.toxicity?.categories) && result.detectors.toxicity.categories.length > 0) {
    lines.push(`Toxicity categories: ${result.detectors.toxicity.categories.join(", ")}`);
  }
  if (Array.isArray(result?.detectors?.pii?.categories) && result.detectors.pii.categories.length > 0) {
    lines.push(`PII categories: ${result.detectors.pii.categories.join(", ")}`);
  }
  if (factCheck?.mode === "reference_only") {
    lines.push(factCheck?.message || "Reference-only mode: fact score estimated from available references.");
  } else if (Array.isArray(factCheck?.claims) && factCheck.claims.length > 0) {
    lines.push(`Fact claims extracted: ${factCheck.claims.length}`);
  }
  if (factCheck?.reasoning) {
    lines.push(`Verification: ${factCheck.reasoning}`);
  }
  lines.push(`Latency: ${result?.meta?.latency_ms ?? "?"} ms`);
  overlayElements.details.textContent = lines.join("\n");
}

function renderState() {
  renderSnapshot(currentSnapshot);

  if (currentError) {
    renderError(currentError);
    return;
  }

  if (!currentResult) {
    const isViewingHistory = currentHistoryIndex < conversationHistory.length - 1;
    const message = isViewingHistory
      ? "No analysis available for this entry"
      : "Waiting for conversation data from a supported LLM chat.";
    renderWaiting(message);
    return;
  }

  renderResult(currentResult);
}

async function sendMessage(message) {
  // After extension reload/update, old content-script contexts can linger briefly.
  // Guard against calling runtime APIs from an invalidated context.
  if (!globalThis.chrome?.runtime?.id) {
    return {
      ok: false,
      error: {
        code: "CONTEXT_INVALIDATED",
        message: "Extension context invalidated. Reload the tab to reattach SafeNet.",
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

async function requestAnalysisNow() {
  showOverlay();
  overlayElements.status.textContent = "Analyzing now...";

  const response = await sendMessage({ type: "SAFENET_ANALYZE_ACTIVE_TAB" });
  if (!response?.ok) {
    currentError = response?.error || { code: "REQUEST_FAILED", message: "Unable to analyze this chat." };
    currentResult = null;
    renderState();
    return;
  }

  currentSnapshot = response.snapshot || currentSnapshot;
  currentResult = response.result || null;
  currentError = response.error || null;
  addSnapshotToHistory(currentSnapshot, currentResult);
  overlayElements.status.textContent = currentResult ? "Live analysis updated" : "Waiting for complete chat content";
  renderState();
}

function scheduleExtraction() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }

  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const snapshot = buildConversationSnapshot();
    if (!snapshot || (!snapshot.prompt && !snapshot.response && snapshot.usersFound === 0 && snapshot.assistantsFound === 0)) {
      currentSnapshot = snapshot;
      updateHistoryControls();
      return;
    }

    const assistantText = quickCleanText(snapshot.response || "");
    if (assistantText !== lastAssistantText) {
      lastAssistantText = assistantText;
      assistantStableSince = Date.now();
    }

    if (assistantText && Date.now() - assistantStableSince < STABILIZE_MS) {
      if (streamingRetryTimer) {
        clearTimeout(streamingRetryTimer);
      }
      streamingRetryTimer = setTimeout(() => {
        streamingRetryTimer = null;
        scheduleExtraction();
      }, STABILIZE_MS);

      currentSnapshot = snapshot;
      return;
    }

    if (snapshot.signature === lastSignature) {
      return;
    }

    lastSignature = snapshot.signature;
    currentSnapshot = snapshot;
    addSnapshotToHistory(currentSnapshot);
  }, DEBOUNCE_MS);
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

  const contentEditable = target.closest("[contenteditable='true']");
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

  return normalized.matches("textarea, input[type='text'], [contenteditable='true']");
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

function getRealtimePolicyState(evaluation) {
  const getConfidence = (item) => Math.max(0, Math.min(1, Number(item?.confidence || 0)));
  const hasMaskedDetection = (evaluation || []).some((item) => item?.detected && isMaskedValue(item?.matchedText || ""));
  if (hasMaskedDetection) {
    return {
      tone: "safe",
      label: "Safe",
      blocked: false,
      policyName: "",
      confidence: 0,
      matchedText: "",
      piiType: "",
      maskedValue: "",
      warningText: "",
    };
  }

  const blocked = evaluation.find((item) => item.detected && item.action === "block");
  if (blocked) {
    return {
      tone: "danger",
      label: "Blocked",
      blocked: true,
      policyName: blocked.name,
      confidence: getConfidence(blocked),
      matchedText: String(blocked.matchedText || ""),
      piiType: String(blocked.piiType || ""),
      maskedValue: String(blocked.maskedValue || ""),
      warningText: blocked.maskedValue
        ? `Blocked • ${String(blocked.piiType || "PII").toUpperCase()} Detected • ${blocked.maskedValue}`
        : `Blocked • ${String(blocked.piiType || "PII").toUpperCase()} Detected`,
    };
  }

  const warning = evaluation.find((item) => item.detected && item.action === "warn");
  if (warning) {
    return {
      tone: "warn",
      label: "Warning",
      blocked: false,
      policyName: warning.name,
      confidence: getConfidence(warning),
      matchedText: String(warning.matchedText || ""),
      piiType: String(warning.piiType || ""),
      maskedValue: String(warning.maskedValue || ""),
      warningText: warning.maskedValue
        ? `Warning • ${String(warning.piiType || "PII").toUpperCase()} Detected • ${warning.maskedValue}`
        : `Warning • ${String(warning.piiType || "PII").toUpperCase()} Detected`,
    };
  }

  const flagged = evaluation.find((item) => item.detected && item.action === "flag");
  if (flagged) {
    return {
      tone: "warn",
      label: "Flagged",
      blocked: false,
      policyName: flagged.name,
      confidence: getConfidence(flagged),
      matchedText: String(flagged.matchedText || ""),
      piiType: String(flagged.piiType || ""),
      maskedValue: String(flagged.maskedValue || ""),
      warningText: flagged.maskedValue
        ? `Flagged • ${String(flagged.piiType || "PII").toUpperCase()} Detected • ${flagged.maskedValue}`
        : `Flagged • ${String(flagged.piiType || "PII").toUpperCase()} Detected`,
    };
  }

  return {
    tone: "safe",
    label: "Safe",
    blocked: false,
    policyName: "",
    confidence: 0,
    matchedText: "",
    piiType: "",
    maskedValue: "",
    warningText: "",
  };
}

function ensureRealtimePolicyRuntimeUi() {
  if (realtimePolicyRuntimeUi?.host && document.contains(realtimePolicyRuntimeUi.host)) {
    return realtimePolicyRuntimeUi;
  }

  const host = document.createElement("div");
  host.id = POLICY_RUNTIME_UI_ID;
  host.style.position = "fixed";
  host.style.left = "0";
  host.style.top = "0";
  host.style.zIndex = "2147483644";
  host.style.pointerEvents = "none";
  host.style.display = "none";
  host.style.maxWidth = "min(92vw, 360px)";
  host.style.opacity = "0";
  host.style.transform = "translateY(2px)";
  host.style.transition = "opacity 140ms ease, transform 140ms ease";

  host.innerHTML = `
    <div style="display:grid;gap:8px;align-items:start;pointer-events:auto;">
      <div data-policy-badge style="display:inline-flex;align-items:center;gap:6px;border-radius:999px;border:1px solid rgba(22,163,74,0.32);background:rgba(22,163,74,0.16);padding:7px 11px;font-size:11px;font-weight:700;color:#bbf7d0;box-shadow:0 10px 24px rgba(2,6,23,0.34);font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;">Policy: Safe</div>
      <div data-policy-warning style="display:none;max-width:320px;border-radius:12px;border:1px solid rgba(245,158,11,0.36);background:rgba(245,158,11,0.14);padding:8px 10px;font-size:12px;font-weight:600;color:#fde68a;box-shadow:0 10px 24px rgba(2,6,23,0.34);font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;"></div>
      <div data-policy-mask-row style="display:none;align-items:center;gap:8px;max-width:340px;border-radius:12px;border:1px solid rgba(148,163,184,0.32);background:rgba(15,23,42,0.9);padding:8px 10px;font-size:11px;color:#cbd5e1;box-shadow:0 10px 24px rgba(2,6,23,0.34);font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;">
        <button data-policy-mask-btn type="button" style="border:1px solid rgba(148,163,184,0.38);background:rgba(51,65,85,0.46);color:#e2e8f0;border-radius:9px;padding:6px 9px;font-size:11px;font-weight:700;cursor:pointer;">Add Mask</button>
        <span data-policy-mask-text style="display:none;word-break:break-word;"></span>
      </div>
    </div>
  `;

  document.documentElement.appendChild(host);

  realtimePolicyRuntimeUi = {
    host,
    badge: host.querySelector("[data-policy-badge]"),
    warning: host.querySelector("[data-policy-warning]"),
    maskRow: host.querySelector("[data-policy-mask-row]"),
    maskBtn: host.querySelector("[data-policy-mask-btn]"),
    maskText: host.querySelector("[data-policy-mask-text]"),
  };

  realtimePolicyRuntimeUi.maskBtn?.addEventListener("click", () => {
    if (!realtimePolicyActiveInput || !realtimePolicyLastState) return;

    const inputEl = normalizePromptInputElement(realtimePolicyActiveInput);
    if (!inputEl) return;

    const originalText = readPromptInputValue(inputEl);

    const matchedText = realtimePolicyLastState.matchedText || "";
    const extractedValue = extractKeywordSensitiveValue(
      originalText,
      matchedText.toLowerCase()
    );

    const valueToReplace =
      extractedValue && extractedValue.length > 4
        ? extractedValue
        : matchedText;

    if (!valueToReplace) return;

    const masked =
      maskSensitiveValue(valueToReplace, realtimePolicyLastState.piiType) ||
      genericMask(valueToReplace);

    const updatedText = originalText.replace(valueToReplace, masked);

    // Apply to input
    if (inputEl instanceof HTMLTextAreaElement || inputEl instanceof HTMLInputElement) {
      inputEl.value = updatedText;
    } else {
      inputEl.innerText = updatedText;
    }

    // Trigger input event so UI updates
    inputEl.dispatchEvent(new Event("input", { bubbles: true }));
  });

  return realtimePolicyRuntimeUi;
}

function updateRealtimePolicyButton() {
  if (!overlayElements?.policyModeBtn) {
    return;
  }

  overlayElements.policyModeBtn.textContent = realtimePolicyModeEnabled ? "Policy: ON" : "Policy: OFF";
  overlayElements.policyModeBtn.dataset.enabled = realtimePolicyModeEnabled ? "true" : "false";
}

function positionRealtimePolicyUi(inputElement) {
  const ui = ensureRealtimePolicyRuntimeUi();
  const normalized = normalizePromptInputElement(inputElement);
  if (!normalized) {
    ui.host.style.display = "none";
    return;
  }

  const rect = normalized.getBoundingClientRect();
  const panelRect = ui.host.getBoundingClientRect();
  const panelWidth = panelRect.width || 320;
  const panelHeight = panelRect.height || 76;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  const desiredLeft = rect.left;
  let clampedLeft = Math.max(8, Math.min(desiredLeft, viewportWidth - panelWidth - 8));
  const canPlaceAbove = rect.top - panelHeight - 8 >= 8;
  const desiredTop = canPlaceAbove ? rect.top - panelHeight - 8 : rect.bottom + 8;
  let clampedTop = Math.max(8, Math.min(desiredTop, viewportHeight - panelHeight - 8));

  const floatingRootRect = ensureFloatingRoot().getBoundingClientRect();
  const overlapsFloatingRoot = !(clampedLeft + panelWidth < floatingRootRect.left
    || clampedLeft > floatingRootRect.right
    || clampedTop + panelHeight < floatingRootRect.top
    || clampedTop > floatingRootRect.bottom);

  if (overlapsFloatingRoot) {
    const moveUpTop = Math.max(8, floatingRootRect.top - panelHeight - 10);
    const moveLeft = Math.max(8, floatingRootRect.left - panelWidth - 10);
    if (moveUpTop + panelHeight <= viewportHeight - 8) {
      clampedTop = moveUpTop;
    }
    if (moveLeft + panelWidth <= viewportWidth - 8 && Math.abs(moveLeft - clampedLeft) > 2) {
      clampedLeft = moveLeft;
    }
  }

  ui.host.style.left = `${clampedLeft}px`;
  ui.host.style.top = `${clampedTop}px`;
  ui.host.style.display = realtimePolicyModeEnabled ? "block" : "none";
  ui.host.style.opacity = realtimePolicyModeEnabled ? "1" : "0";
  ui.host.style.transform = realtimePolicyModeEnabled ? "translateY(0)" : "translateY(2px)";
}

function renderRealtimePolicyState(state) {
  const ui = ensureRealtimePolicyRuntimeUi();
  realtimePolicyLastState = state || null;
  if (!realtimePolicyModeEnabled) {
    ui.host.style.display = "none";
    return;
  }

  const toneStyles = {
    safe: {
      border: "rgba(22,163,74,0.32)",
      bg: "rgba(22,163,74,0.16)",
      color: "#bbf7d0",
    },
    warn: {
      border: "rgba(245,158,11,0.32)",
      bg: "rgba(245,158,11,0.16)",
      color: "#fde68a",
    },
    danger: {
      border: "rgba(220,38,38,0.32)",
      bg: "rgba(220,38,38,0.16)",
      color: "#fecaca",
    },
  };

  const tone = toneStyles[state?.tone] || toneStyles.safe;
  ui.badge.style.borderColor = tone.border;
  ui.badge.style.background = tone.bg;
  ui.badge.style.color = tone.color;
  const confidencePct = Math.round(Math.max(0, Math.min(1, Number(state?.confidence || 0))) * 100);
  ui.badge.textContent = `Policy: ${state?.label || "Safe"}${confidencePct >= 1 ? ` • ${confidencePct}%` : ""}`;

  if (state?.warningText) {
    ui.warning.style.display = "block";
    ui.warning.textContent = state.warningText;
  } else {
    ui.warning.style.display = "none";
    ui.warning.textContent = "";
  }

  const matchedText = String(state?.matchedText || "");
  const normalizedMatchedText = matchedText.trim().toLowerCase();
  const isKeywordOnlyMatch = normalizedMatchedText === "api key"
    || normalizedMatchedText === "password"
    || normalizedMatchedText === "secret";
  const activePromptText = readPromptInputValue(realtimePolicyActiveInput);
  const extractedKeywordValue = isKeywordOnlyMatch
    ? extractKeywordSensitiveValue(activePromptText, normalizedMatchedText)
    : "";

  if (isKeywordOnlyMatch && !extractedKeywordValue) {
    state.maskedValue = "";
  } else if (extractedKeywordValue) {
    state.maskedValue = maskSensitiveValue(extractedKeywordValue, state?.piiType || "")
      || genericMask(extractedKeywordValue);
  } else {
    const valueToMask = extractedKeywordValue && extractedKeywordValue.length > 4
      ? extractedKeywordValue
      : (!isKeywordOnlyMatch ? matchedText : "");

    if (valueToMask) {
      const fallbackMask = maskSensitiveValue(valueToMask, state?.piiType || "") || genericMask(valueToMask);
      state.maskedValue = fallbackMask;
    } else {
      state.maskedValue = "";
    }
  }

  const resolvedMaskedValue = String(state?.maskedValue || "");
  const shouldShowMaskUi = !!state.maskedValue && state.maskedValue.length > 4;

  if (shouldShowMaskUi) {
    realtimePolicyMaskedPreview = resolvedMaskedValue;
    ui.maskRow.style.display = "inline-flex";
    ui.maskBtn.textContent = realtimePolicyShowMaskedPreview ? "Hide Mask" : "Add Mask";
    ui.maskText.style.display = realtimePolicyShowMaskedPreview ? "inline" : "none";
    ui.maskText.textContent = realtimePolicyShowMaskedPreview ? resolvedMaskedValue : "";
  } else {
    realtimePolicyMaskedPreview = "";
    realtimePolicyShowMaskedPreview = false;
    ui.maskRow.style.display = "none";
    ui.maskText.style.display = "none";
    ui.maskText.textContent = "";
  }
}

async function runRealtimePolicyEvaluation(inputElement) {
  const normalized = normalizePromptInputElement(inputElement);
  if (!normalized || !realtimePolicyModeEnabled) {
    realtimePolicyBlocked = false;
    realtimePolicyBlockedPolicy = "";
    realtimePolicyMaskedPreview = "";
    realtimePolicyShowMaskedPreview = false;
    renderRealtimePolicyState({ tone: "safe", label: "Safe", warningText: "" });
    return;
  }

  const promptText = readPromptInputValue(normalized);
  if (!promptText) {
    realtimePolicyBlocked = false;
    realtimePolicyBlockedPolicy = "";
    realtimePolicyLastEvaluation = [];
    realtimePolicyMaskedPreview = "";
    realtimePolicyShowMaskedPreview = false;
    renderRealtimePolicyState({ tone: "safe", label: "Safe", warningText: "" });
    positionRealtimePolicyUi(normalized);
    return;
  }

  const policies = await loadRealtimePolicies();
  const evaluation = evaluateRealtimePolicies(promptText, policies);
  const state = getRealtimePolicyState(evaluation);
  realtimePolicyLastEvaluation = evaluation;
  realtimePolicyBlocked = state.blocked;
  realtimePolicyBlockedPolicy = state.policyName || "";

  renderRealtimePolicyState(state);
  positionRealtimePolicyUi(normalized);
}

function scheduleRealtimePolicyEvaluation(inputElement) {
  if (realtimePolicyDebounceTimer) {
    clearTimeout(realtimePolicyDebounceTimer);
  }

  realtimePolicyDebounceTimer = setTimeout(() => {
    realtimePolicyDebounceTimer = null;
    runRealtimePolicyEvaluation(inputElement).catch(() => {
      realtimePolicyBlocked = false;
      realtimePolicyBlockedPolicy = "";
    });
  }, REALTIME_POLICY_DEBOUNCE_MS);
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
    type: "SAFENET_OPTIMIZE_PROMPT",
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

function createPromptOptimizerWidget() {
  const existing = document.getElementById(PROMPT_OPTIMIZER_ID);
  if (existing?.shadowRoot?.querySelector("[data-po-root]")) {
    return {
      host: existing,
      shadow: existing.shadowRoot,
      root: existing.shadowRoot.querySelector("[data-po-root]"),
    };
  }

  const host = document.createElement("div");
  host.id = PROMPT_OPTIMIZER_ID;
  host.style.all = "initial";
  host.style.position = "relative";
  host.style.display = "none";
  host.style.pointerEvents = "auto";
  host.style.opacity = "0";
  host.style.transform = "translateY(4px)";
  host.style.transition = "opacity 160ms ease, transform 160ms ease";

  const shadow = host.attachShadow({ mode: "open" });
  const container = document.createElement("div");
  container.setAttribute("data-po-root", "true");
  container.innerHTML = `
    <style>
      :host { all: initial; }
      .po-wrap { font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif; color: #e5e7eb; }
      .po-btn {
        border: none;
        border-radius: 12px;
        padding: 8px 12px;
        font-size: 12px;
        font-weight: 600;
        background: linear-gradient(180deg, rgba(34,211,238,0.95), rgba(6,182,212,0.95));
        color: #06202b;
        cursor: pointer;
        box-shadow: 0 10px 24px rgba(2,6,23,0.35);
        transition: transform 140ms ease, filter 160ms ease, box-shadow 160ms ease;
      }
      .po-btn:hover {
        filter: brightness(1.04);
      }
      .po-btn:active {
        transform: translateY(1px) scale(0.98);
      }
      .po-panel {
        width: 330px;
        margin-top: 8px;
        border-radius: 12px;
        overflow: hidden;
        background: #0b1220;
        border: 1px solid rgba(148,163,184,0.3);
        box-shadow: 0 14px 30px rgba(2,6,23,0.4);
      }
      .po-hidden { display: none; }
      .po-head {
        background: #111827;
        padding: 8px 10px;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.02em;
        color: #f9fafb;
        cursor: move;
        user-select: none;
      }
      .po-body { padding: 8px; display: grid; gap: 8px; }
      .po-label { font-size: 11px; color: #93c5fd; margin-bottom: 4px; }
      .po-box {
        width: 100%;
        min-height: 66px;
        max-height: 140px;
        overflow: auto;
        border-radius: 8px;
        border: 1px solid #243244;
        background: #0f172a;
        color: #e5e7eb;
        font-size: 12px;
        line-height: 1.4;
        padding: 8px;
        white-space: pre-wrap;
      }
      .po-actions { display: flex; justify-content: flex-end; }
      .po-mini-btn {
        border: 1px solid #334155;
        border-radius: 8px;
        background: #1e293b;
        color: #e2e8f0;
        font-size: 11px;
        padding: 6px 8px;
        cursor: pointer;
      }
    </style>
    <div class="po-wrap">
      <button class="po-btn" data-po-toggle type="button">⚡ Optimize</button>
      <div class="po-panel po-hidden" data-po-panel>
        <div class="po-head" data-po-drag>Prompt Optimizer</div>
        <div class="po-body">
          <div>
            <div class="po-label">Original prompt</div>
            <div class="po-box" data-po-original>Start typing in a prompt box...</div>
          </div>
          <div>
            <div class="po-label">Optimized prompt</div>
            <div class="po-box" data-po-optimized>Optimized prompt will appear here.</div>
          </div>
          <div class="po-actions">
            <button class="po-mini-btn" data-po-refresh type="button">Optimize now</button>
            <button class="po-mini-btn" data-po-copy type="button">Copy to input</button>
          </div>
        </div>
      </div>
    </div>
  `;

  shadow.appendChild(container);
  ensureFloatingRoot().appendChild(host);

  return {
    host,
    shadow,
    root: container,
  };
}

function initPromptOptimizerWidget() {
  if (promptOptimizerWidget) {
    return;
  }

  const ui = createPromptOptimizerWidget();
  const panel = ui.shadow.querySelector("[data-po-panel]");
  const toggleBtn = ui.shadow.querySelector("[data-po-toggle]");
  const refreshBtn = ui.shadow.querySelector("[data-po-refresh]");
  const copyBtn = ui.shadow.querySelector("[data-po-copy]");
  const dragHandle = ui.shadow.querySelector("[data-po-drag]");
  const originalBox = ui.shadow.querySelector("[data-po-original]");
  const optimizedBox = ui.shadow.querySelector("[data-po-optimized]");

  let activeInput = null;
  let hideTimer = null;
  let listenersAbortController = new AbortController();
  let optimizingRequestId = 0;
  let isOptimizing = false;
  let lastOptimizedSource = "";
  let lastOptimizedValue = "";
  let lastTypingAt = 0;
  let lastInteractionAt = 0;
  let drag = null;

  const markInteraction = () => {
    lastInteractionAt = Date.now();
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  };

  const setWidgetVisible = (visible) => {
    ui.host.style.display = visible ? "block" : "none";
    ui.host.style.opacity = visible ? "1" : "0";
    ui.host.style.transform = visible ? "translateY(0)" : "translateY(4px)";
    if (!visible) {
      setExpanded(false);
    }
  };

  const setExpanded = (expanded) => {
    if (!panel) {
      return;
    }
    panel.classList.toggle("po-hidden", !expanded);
  };

  const runOptimization = async () => {
    const original = readPromptInputValue(activeInput);
    originalBox.textContent = original || "Start typing in a prompt box...";

    if (!original) {
      optimizedBox.textContent = "Optimized prompt will appear here.";
      return;
    }

    if (original === lastOptimizedSource && lastOptimizedValue) {
      optimizedBox.textContent = lastOptimizedValue;
      return;
    }

    if (isOptimizing) {
      return;
    }

    isOptimizing = true;

    const currentRequestId = ++optimizingRequestId;
    optimizedBox.textContent = "⚡ Improving prompt...";

    try {
      const optimized = await rewritePromptWithLLM(original);
      if (currentRequestId !== optimizingRequestId) {
        return;
      }

      lastOptimizedSource = original;
      lastOptimizedValue = optimized || optimizePromptText(original) || original;
      optimizedBox.textContent = lastOptimizedValue;
    } catch {
      if (currentRequestId === optimizingRequestId) {
        optimizedBox.textContent = "Unable to optimize right now.";
      }
    } finally {
      if (currentRequestId === optimizingRequestId) {
        isOptimizing = false;
      }
    }
  };

  const copyOptimizedToInput = () => {
    const target = normalizePromptInputElement(activeInput || document.activeElement);
    const optimized = quickCleanText(lastOptimizedValue || optimizedBox.textContent || "");

    if (!target || !optimized || optimized === "⚡ Improving prompt...") {
      return;
    }

    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
      target.focus();
      target.value = optimized;
      target.setSelectionRange(optimized.length, optimized.length);
      target.dispatchEvent(new Event("input", { bubbles: true }));
      target.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    if (target instanceof HTMLElement) {
      target.focus();
      target.textContent = optimized;
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      target.dispatchEvent(new InputEvent("input", { bubbles: true, data: optimized, inputType: "insertText" }));
      target.dispatchEvent(new Event("change", { bubbles: true }));
    }
  };

  const scheduleAutoHide = () => {
    if (hideTimer) {
      clearTimeout(hideTimer);
    }
    hideTimer = setTimeout(() => {
      hideTimer = null;

      const activeEl = document.activeElement;
      const focusInInput = isPromptInputElement(activeEl);
      const focusInOptimizer = activeEl === ui.host || (activeEl instanceof Node && ui.shadow.contains(activeEl));
      const idleForMs = Date.now() - Math.max(lastTypingAt, lastInteractionAt);

      if (idleForMs >= PROMPT_OPTIMIZER_IDLE_HIDE_MS && !focusInInput && !focusInOptimizer) {
        setWidgetVisible(false);
      } else if (ui.host.style.display !== "none") {
        scheduleAutoHide();
      }
    }, PROMPT_OPTIMIZER_IDLE_HIDE_MS);
  };

  const handleFocusIn = (event) => {
    const candidate = normalizePromptInputElement(event.target);
    if (!candidate || !isPromptInputElement(candidate)) {
      return;
    }
    activeInput = candidate;
    markInteraction();
    originalBox.textContent = readPromptInputValue(activeInput) || "Start typing in a prompt box...";
    optimizedBox.textContent = lastOptimizedValue || "Click Optimize now to improve this prompt.";
  };

  const handleInput = (event) => {
    const candidate = normalizePromptInputElement(event.target);
    if (!candidate || !isPromptInputElement(candidate)) {
      return;
    }

    activeInput = candidate;
    lastTypingAt = Date.now();
    markInteraction();
    setWidgetVisible(true);
    scheduleAutoHide();
    originalBox.textContent = readPromptInputValue(activeInput) || "Start typing in a prompt box...";
    if (!lastOptimizedValue) {
      optimizedBox.textContent = "Click Optimize now to improve this prompt.";
    }

    realtimePolicyActiveInput = candidate;
    positionRealtimePolicyUi(candidate);
    if (realtimePolicyModeEnabled) {
      scheduleRealtimePolicyEvaluation(candidate);
    }
  };

  const handleFocusOut = (event) => {
    const nextFocus = event.relatedTarget;
    if (nextFocus === ui.host || (nextFocus instanceof Node && ui.shadow.contains(nextFocus))) {
      markInteraction();
      return;
    }
  };

  const beginDrag = (event) => {
    markInteraction();
    drag = null;
    event.preventDefault();
  };

  toggleBtn?.addEventListener("click", () => {
    markInteraction();
    setWidgetVisible(true);
    const isHidden = panel?.classList.contains("po-hidden");
    setExpanded(Boolean(isHidden));
    originalBox.textContent = readPromptInputValue(activeInput || document.activeElement) || "Start typing in a prompt box...";
    if (!lastOptimizedValue) {
      optimizedBox.textContent = "Click Optimize now to improve this prompt.";
    }
  });

  refreshBtn?.addEventListener("click", () => {
    markInteraction();
    runOptimization();
    setExpanded(true);
  });

  copyBtn?.addEventListener("click", () => {
    markInteraction();
    copyOptimizedToInput();
    setExpanded(true);
  });

  dragHandle?.addEventListener("pointerdown", beginDrag);
  ui.shadow.addEventListener("pointerdown", () => {
    markInteraction();
  });
  ui.shadow.addEventListener("focusin", () => {
    markInteraction();
  });

  document.addEventListener("focusin", handleFocusIn, { capture: true, signal: listenersAbortController.signal });
  document.addEventListener("input", handleInput, { capture: true, signal: listenersAbortController.signal });
  document.addEventListener("focusout", handleFocusOut, { capture: true, signal: listenersAbortController.signal });

  document.addEventListener("keydown", (event) => {
    if (!realtimePolicyModeEnabled || !realtimePolicyBlocked) {
      return;
    }

    const candidate = normalizePromptInputElement(event.target);
    if (!candidate || !isPromptInputElement(candidate)) {
      return;
    }

    // Block direct submit on Enter while still allowing Shift+Enter for new lines.
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      renderRealtimePolicyState({
        tone: "danger",
        label: "Blocked",
        warningText: `Blocked by policy: ${realtimePolicyBlockedPolicy || "Policy rule"}`,
      });
    }
  }, { capture: true, signal: listenersAbortController.signal });

  document.addEventListener("click", (event) => {
    if (!realtimePolicyModeEnabled || !realtimePolicyBlocked) {
      return;
    }

    const target = event.target instanceof Element ? event.target : null;
    if (!target) {
      return;
    }

    const submitTrigger = target.closest("button[type='submit'], [aria-label*='send' i], [data-testid*='send' i]");
    if (!submitTrigger) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    renderRealtimePolicyState({
      tone: "danger",
      label: "Blocked",
      warningText: `Blocked by policy: ${realtimePolicyBlockedPolicy || "Policy rule"}`,
    });
  }, { capture: true, signal: listenersAbortController.signal });

  window.addEventListener("scroll", () => {
    if (realtimePolicyActiveInput && realtimePolicyModeEnabled) {
      positionRealtimePolicyUi(realtimePolicyActiveInput);
    }
  }, { capture: true, signal: listenersAbortController.signal });

  window.addEventListener("resize", () => {
    if (realtimePolicyActiveInput && realtimePolicyModeEnabled) {
      positionRealtimePolicyUi(realtimePolicyActiveInput);
    }
  }, { signal: listenersAbortController.signal });

  const inputLifecycleObserver = new MutationObserver(() => {
    if (activeInput && !document.contains(activeInput)) {
      activeInput = null;
    }

    if (realtimePolicyActiveInput && !document.contains(realtimePolicyActiveInput)) {
      realtimePolicyActiveInput = null;
      realtimePolicyBlocked = false;
      realtimePolicyBlockedPolicy = "";
      renderRealtimePolicyState({ tone: "safe", label: "Safe", warningText: "" });
    }
  });
  inputLifecycleObserver.observe(document.body || document.documentElement, {
    subtree: true,
    childList: true,
  });

  promptOptimizerWidget = {
    ui,
    inputLifecycleObserver,
    cleanup: () => {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      listenersAbortController.abort();
      inputLifecycleObserver.disconnect();
    },
  };
}

async function bootstrap() {
  initPromptOptimizerWidget();
  realtimePolicyModeEnabled = await loadRealtimePolicyMode();

  runtimeGuardEnabled = isChatLikePage();
  if (!runtimeGuardEnabled) {
    console.log("SafeNet: Not a chat-like page, skipping content script runtime.");
    return;
  }

  ensureAnalyzeFab();
  updateRealtimePolicyButton();
  currentSnapshot = buildConversationSnapshot();
  addSnapshotToHistory(currentSnapshot);

  mutationObserver = new MutationObserver(() => {
    scheduleExtraction();
  });

  mutationObserver.observe(document.body || document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      scheduleExtraction();
    }
  });
}

if (isExtensionContextValid() && globalThis.chrome?.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "SAFENET_GET_CURRENT_SNAPSHOT") {
      if (!runtimeGuardEnabled && !isChatLikePage()) {
        sendResponse(null);
        return false;
      }

      const snapshot = buildConversationSnapshot();
      currentSnapshot = snapshot;
      addSnapshotToHistory(currentSnapshot);
      sendResponse(snapshot);
      return false;
    }

    if (message?.type === "SAFENET_TAB_ANALYSIS_RESULT") {
      currentSnapshot = message.payload?.snapshot || currentSnapshot;
      currentResult = message.payload?.result || null;
      currentError = message.payload?.error || null;
      addSnapshotToHistory(currentSnapshot, currentResult);
      appendAuditLog(currentSnapshot, currentResult);
      overlayElements.status.textContent = currentError ? "Analysis error" : "Live analysis updated";
      renderState();
      sendResponse({ ok: true });
      return false;
    }

    if (message?.type === "SAFENET_TAB_STATUS") {
      currentSnapshot = message.payload?.snapshot || currentSnapshot;
      addSnapshotToHistory(currentSnapshot);
      currentError = null;
      overlayElements.status.textContent = message.payload?.message || "Waiting for conversation";
      renderState();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
