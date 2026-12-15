import { FormEvent, KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useLocale, useTranslations } from "use-intl";
import AddCommentRounded from "@mui/icons-material/AddCommentRounded";
import ArrowDownwardRounded from "@mui/icons-material/ArrowDownwardRounded";
import ArrowDropDownRounded from "@mui/icons-material/ArrowDropDownRounded";
import ArrowUpwardRounded from "@mui/icons-material/ArrowUpwardRounded";
import CheckRounded from "@mui/icons-material/CheckRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ContentCopyRounded from "@mui/icons-material/ContentCopyRounded";
import DataObjectRounded from "@mui/icons-material/DataObjectRounded";
import DescriptionRounded from "@mui/icons-material/DescriptionRounded";
import DownloadRounded from "@mui/icons-material/DownloadRounded";
import EditRounded from "@mui/icons-material/EditRounded";
import ExploreRounded from "@mui/icons-material/ExploreRounded";
import ForumRounded from "@mui/icons-material/ForumRounded";
import HistoryRounded from "@mui/icons-material/HistoryRounded";
import HubRounded from "@mui/icons-material/HubRounded";
import KeyboardArrowDownRounded from "@mui/icons-material/KeyboardArrowDownRounded";
import KeyboardArrowUpRounded from "@mui/icons-material/KeyboardArrowUpRounded";
import LocalLibraryRounded from "@mui/icons-material/LocalLibraryRounded";
import MoreVertRounded from "@mui/icons-material/MoreVertRounded";
import NorthEastRounded from "@mui/icons-material/NorthEastRounded";
import ReplayRounded from "@mui/icons-material/ReplayRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import ShieldRounded from "@mui/icons-material/ShieldRounded";
import StopRounded from "@mui/icons-material/StopRounded";
import {
  Alert,
  AppBar,
  Avatar,
  Box,
  Button,
  Card,
  CardActionArea,
  Chip,
  CircularProgress,
  Divider,
  Fab,
  IconButton,
  Link as MuiLink,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  Select,
  Snackbar,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { PortalMark } from "@/components/icons";
import { PrivacyDialog } from "@/components/dialogs";
import { AnswerFeedback } from "@/components/visitor-improvement";
import { ChatHistoryDrawer } from "@/components/chat-history-drawer";
import { LanguageSwitcher } from "@/components/language-switcher";
import { MarkdownMessage } from "@/components/markdown-message";
import { pendingCopy } from "@/lib/answer-pending";
import { getAssistantDisplayState, getFinishAnnouncementKey, safeErrorMessage } from "@/lib/assistant-failure";
import { downloadChatExport, type ChatExportFormat } from "@/lib/chat-export";
import { findMessageMatches } from "@/lib/chat-search";
import { loadAnswerModel, parseModelCatalog, resolveAnswerModel, saveAnswerModel, type ModelCatalog } from "@/lib/model-selection";
import { createSendGate } from "@/lib/send-gate";
import {
  createConversation,
  createConversationId,
  emptyChatHistory,
  higherAnswerRoute,
  loadChatHistory,
  messageText,
  parseAnswerRoute,
  titleFromMessages,
  type ChatConversation,
  type ChatHistory,
} from "@/lib/chat-storage";
import { PyBotOutput, PyBotProcess } from "@/components/pybot-output";
import { readBrowserChatHistory, removeBrowserChatHistory, writeBrowserChatHistory } from "@/lib/chat-history-database";
import { chatRequestMessages, hasPyBotProcess, isPyBotExperiment } from "@/lib/pybot-experiment";
import type { ChatUIMessage } from "@/lib/types";
import {
  automaticQuestionAuthorized,
  clearLocalImprovementNotes,
  createSample,
  forgetUnsentSample,
  IMPROVEMENT_VERSION,
  pairedQuestion,
  readImprovementSettings,
  redactSharedText,
  rememberAutomaticQuestion,
  sendImprovement,
  useImprovementSettings,
  visibleSharedText,
} from "@/lib/visitor-improvement";

const SUGGESTION_IDS = ["portal", "topics", "guide", "ecosystem", "identity", "history"] as const;
const PROMPT_ICONS = [LocalLibraryRounded, ExploreRounded, ForumRounded, HubRounded, ShieldRounded, HistoryRounded];

type Health = {
  modelMode: "mock" | "live" | "unconfigured";
  answerRouting?: { pyBotEnabled?: boolean; thinkingSwitchable?: boolean };
  remoteReferences?: { outcome: "never" | "ok" | "empty" | "degraded" | "failed" };
  referenceSync?: { status: "ran" | "not-run" | "interrupted"; runningSince?: string | null; warnings?: string[] };
};

function AnswerPending({ messages }: { messages: ChatUIMessage[] }) {
  const questions = messages.filter((message) => message.role === "user");
  const copy = pendingCopy(messageText(questions[questions.length - 1]), questions.length - 1);
  const t = useTranslations();
  const [stillWaiting, setStillWaiting] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setStillWaiting(true), 5000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <Stack direction="row" role="status" sx={{ alignItems: "center", gap: 1.25, minHeight: 34 }}>
      <CircularProgress aria-hidden="true" color="primary" size={14} thickness={4} />
      <Typography color="text.secondary" sx={{ fontSize: 14 }}>
        {t(`Messages.pending.${stillWaiting ? copy.followUp : copy.initial}`)}
      </Typography>
    </Stack>
  );
}

const modelLabels: Record<string, string> = {
  pybot: "Composer.modelPyBot",
  "pybot-thinking": "Composer.modelPyBotThinking",
  "pybot-deep-thinking": "Composer.modelPyBotDeepThinking",
};

export function ChatPortal() {
  const t = useTranslations();
  const locale = useLocale();
  const improvement = useImprovementSettings();
  const [improvementNotice, setImprovementNotice] = useState("");
  const automaticRequest = useRef<{ questionId: string; authorization: string; serverConfirmed: boolean } | null>(null);
  const [input, setInput] = useState("");
  const [deepThinking, setDeepThinking] = useState(false);
  const [modelCatalog, setModelCatalog] = useState<ModelCatalog | null>(null);
  const [answerModel, setAnswerModel] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const [health, setHealth] = useState<Health | null>(null);
  const [online, setOnline] = useState(true);
  const [announcement, setAnnouncement] = useState("");
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyNoticeOpen, setHistoryNoticeOpen] = useState(false);
  const [mobileMenuAnchorEl, setMobileMenuAnchorEl] = useState<HTMLElement | null>(null);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);
  const [exportAnchorEl, setExportAnchorEl] = useState<HTMLElement | null>(null);
  const [showJump, setShowJump] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchReturnFocusRef = useRef<HTMLElement | null>(null);
  const messageRefs = useRef(new Map<string, HTMLElement>());
  const followOutputRef = useRef(true);
  const interruptedRef = useRef(false);
  const messagesRef = useRef<ChatUIMessage[]>([]);
  const conversationsRef = useRef<ChatConversation[]>([]);
  const activeConversationIdRef = useRef("");
  const pendingHistoryOpenRef = useRef(false);
  const sendGateRef = useRef(createSendGate());
  const pyBotDeliveryStart = useRef<number | undefined>(undefined);
  const refreshHealth = useCallback(() => {
    fetch("/api/health", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: Health | null) => setHealth(data))
      .catch(() => setHealth(null));
  }, []);
  const transport = useMemo(() => new DefaultChatTransport<ChatUIMessage>({
    prepareSendMessagesRequest: ({ id, messages, trigger, messageId, body }) => ({
      body: { ...body, id, trigger, messageId, messages: chatRequestMessages(messages) },
    }),
  }), []);

  const chatRequestOptions = (statistics: boolean, automatic: boolean) => {
    const conversationId = activeConversationIdRef.current;
    const current = conversationsRef.current.find((item) => item.id === conversationId);
    let answerRoute = current?.answerRoute;
    try {
      const stored = loadChatHistory(window.localStorage).conversations.find((item) => item.id === conversationId);
      answerRoute = higherAnswerRoute(stored?.answerRoute, answerRoute);
    } catch {
      // A disabled browser store still supports the current in-memory conversation.
    }
    return { body: {
      conversationId,
      answerRouteReceipt: answerRoute?.receipt,
      reasoningEffort: deepThinking ? "high" : "low",
      ...(answerModel && { answerModel }),
      ...(statistics && { improvementStatistics: { version: IMPROVEMENT_VERSION, enabled: true } }),
      ...(automatic && { improvementAutomatic: true }),
    } };
  };

  // 计时只发生在流事件回调里，不在渲染期间读取时钟。
  const markPyBotDelivery = useCallback(() => {
    pyBotDeliveryStart.current = performance.now();
  }, []);

  const takePyBotDelivery = useCallback((message: ChatUIMessage) => {
    const deliveryStart = pyBotDeliveryStart.current;
    pyBotDeliveryStart.current = undefined;
    if (deliveryStart === undefined || !message.parts.some((part) => part.type === "data-pybot-debug")) return undefined;
    return Math.round(performance.now() - deliveryStart);
  }, []);

  const {
    messages,
    setMessages,
    sendMessage,
    stop,
    status,
    error,
    clearError,
  } = useChat<ChatUIMessage>({
    id: "reference-portal",
    transport,
    throttle: 80,
    onData: (part) => {
      if (part.type === "data-pybot-experiment") markPyBotDelivery();
      if (part.type === "data-improvement-answer") {
        const pending = automaticRequest.current;
        if (pending && part.data === pending.questionId) pending.serverConfirmed = true;
        return;
      }
      if (part.type !== "data-answer-route" || !part.data || typeof part.data !== "object") return;
      const data = part.data as { conversationId?: unknown };
      if (typeof data.conversationId !== "string") return;
      const receipt = parseAnswerRoute(part.data);
      if (!receipt) return;
      const current = conversationsRef.current.find((item) => item.id === data.conversationId);
      if (!current) return;
      const answerRoute = higherAnswerRoute(current.answerRoute, receipt);
      if (answerRoute?.receipt === current.answerRoute?.receipt) return;
      conversationsRef.current = conversationsRef.current.map((item) =>
        item.id === current.id ? { ...item, answerRoute } : item,
      );
      setConversations(conversationsRef.current);
      try {
        void writeBrowserChatHistory(window.localStorage, {
          activeId: activeConversationIdRef.current,
          conversations: conversationsRef.current,
        }).then((saved) => { if (!saved) setStorageWarning(true); }).catch(() => setStorageWarning(true));
      } catch {
        setStorageWarning(true);
      }
    },
    onFinish: ({ isAbort, isDisconnect, isError, message, messages: completed, finishReason }) => {
      sendGateRef.current.release();
      const pending = automaticRequest.current;
      const answerIndex = completed.findLastIndex((item) => item.id === message.id && item.role === "assistant");
      const question = answerIndex > 0 ? completed[answerIndex - 1] : undefined;
      if (pending && question?.role === "user" && question.id === pending.questionId) {
        automaticRequest.current = null;
        if (pending.serverConfirmed && !isAbort && !isDisconnect && !isError &&
            finishReason !== "content-filter" && finishReason !== "tool-calls" && finishReason !== "error" &&
            readImprovementSettings().automatic === pending.authorization) {
          const user = visibleSharedText(question);
          const assistant = visibleSharedText(message);
          if (user && assistant) {
            const answerKey = `${activeConversationIdRef.current}:${message.id}`;
            const sample = redactSharedText(user) === user && redactSharedText(assistant) === assistant
              ? createSample("automatic", answerKey, [{ user, assistant }]) : undefined;
            if (sample && readImprovementSettings().automatic === pending.authorization) {
              void sendImprovement(sample.submission, sample.credential)
                .catch(() => setImprovementNotice(t("Improvement.autoSkipped")));
            } else {
              if (sample) forgetUnsentSample(sample.credential);
              setImprovementNotice(t("Improvement.autoSkipped"));
            }
          }
        }
      }
      const elapsedMs = takePyBotDelivery(message);
      if (elapsedMs !== undefined) {
        setMessages((current) => current.map((item) => item.id === message.id
          ? { ...item, parts: [...item.parts, { type: "data-pybot-debug", data: { kind: "timing", stage: "browser-delivery", elapsedMs } }] }
          : item));
      }
      if (isAbort || isDisconnect || isError || finishReason === "error") interruptedRef.current = true;
      const emptyAnswer = !isAbort && !isDisconnect && !isError && !isPyBotExperiment(message) && !hasPyBotProcess(message) && !messageText(message).trim();
      const announcementKey = getFinishAnnouncementKey({ isEmpty: emptyAnswer, isAbort, isDisconnect, isError });
      if (announcementKey) setAnnouncement(t(announcementKey));
      if (pendingHistoryOpenRef.current) {
        pendingHistoryOpenRef.current = false;
        setHistoryNoticeOpen(false);
        setHistoryOpen(true);
        setAnnouncement(t("Announcement.historyOpened"));
      }
      refreshHealth();
    },
    onError: () => {
      sendGateRef.current.release();
      setAnnouncement(t("Announcement.failed"));
    },
  });

  const busy = status === "submitted" || status === "streaming";
  // Keep the placeholder out of the model context, history and exports.
  const visibleMessages: ChatUIMessage[] = busy && messages.at(-1)?.role === "user"
    ? [...messages, { id: "pending-answer", role: "assistant", parts: [] }]
    : messages;
  const searchMatches = useMemo(() => findMessageMatches(messages, searchQuery), [messages, searchQuery]);
  const activeSearchId = searchMatches.length
    ? searchMatches[Math.min(searchIndex, searchMatches.length - 1)]
    : undefined;

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    activeConversationIdRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      let loaded: ChatHistory;
      try {
        loaded = await readBrowserChatHistory(window.localStorage);
      } catch {
        loaded = emptyChatHistory();
        setStorageWarning(true);
      }
      if (cancelled) return;
      conversationsRef.current = loaded.conversations;
      activeConversationIdRef.current = loaded.activeId;
      setConversations(loaded.conversations);
      setActiveConversationId(loaded.activeId);
      const active = loaded.conversations.find((conversation) => conversation.id === loaded.activeId);
      setMessages(active?.messages ?? []);
      setHydrated(true);
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, [setMessages]);

  useEffect(() => {
    if (status !== "ready" || !interruptedRef.current) return;
    interruptedRef.current = false;
    setMessages((current) => {
      let lastAssistantIndex = -1;
      current.forEach((message, index) => {
        if (message.role === "assistant") lastAssistantIndex = index;
      });
      return current.map((message, index) =>
        index === lastAssistantIndex ? { ...message, metadata: { ...message.metadata, interrupted: true } } : message,
      );
    });
  }, [status, setMessages]);

  const commitActiveConversation = useCallback((nextMessages: ChatUIMessage[]) => {
    const activeId = activeConversationIdRef.current;
    if (!activeId) return;
    conversationsRef.current = conversationsRef.current.map((conversation) =>
      conversation.id === activeId
        ? {
            ...conversation,
            messages: nextMessages,
            updatedAt: nextMessages.length ? Date.now() : conversation.updatedAt,
            title: conversation.title || titleFromMessages(nextMessages),
          }
        : conversation,
    );
    setConversations(conversationsRef.current);
  }, []);

  const persistChat = useCallback(() => {
    const activeId = activeConversationIdRef.current;
    if (!activeId) return;
    try {
      void writeBrowserChatHistory(window.localStorage, { activeId, conversations: conversationsRef.current })
        .then((saved) => { if (!saved) setStorageWarning(true); })
        .catch(() => setStorageWarning(true));
    } catch {
      setStorageWarning(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated || busy) return;
    const timer = window.setTimeout(() => {
      commitActiveConversation(messages);
      persistChat();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [messages, status, hydrated, busy, commitActiveConversation, persistChat]);

  useEffect(() => {
    if (!hydrated) return;
    const persist = () => {
      commitActiveConversation(messagesRef.current);
      persistChat();
    };
    window.addEventListener("pagehide", persist);
    return () => window.removeEventListener("pagehide", persist);
  }, [hydrated, commitActiveConversation, persistChat]);

  useEffect(() => {
    refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/models", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: unknown) => {
        if (cancelled) return;
        const catalog = parseModelCatalog(data);
        let stored = "";
        try {
          stored = loadAnswerModel(window.localStorage);
        } catch {
          stored = "";
        }
        setModelCatalog(catalog);
        setAnswerModel(resolveAnswerModel(catalog, stored));
      })
      .catch(() => {
        if (cancelled) return;
        setModelCatalog(null);
        setAnswerModel("");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectAnswerModel = (model: string) => {
    setAnswerModel(model);
    try {
      saveAnswerModel(window.localStorage, model);
    } catch {
      // 存储不可用时只在本次会话内生效。
    }
  };

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || busy) return;
      if (messagesRef.current.length === 0) return;
      event.preventDefault();
      if (searchOpen) {
        searchInputRef.current?.focus();
        return;
      }
      const active = document.activeElement;
      searchReturnFocusRef.current = active instanceof HTMLElement ? active : textareaRef.current;
      setSearchOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, searchOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.key !== "/") return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true'], [role='dialog'], [role='menu']")) return;
      event.preventDefault();
      textareaRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const container = scrollRef.current;
      if (!container) return;
      if (messages.length === 0) {
        followOutputRef.current = true;
        setShowJump(false);
        container.scrollTop = 0;
      } else if (followOutputRef.current) {
        container.scrollTop = container.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, busy]);

  useEffect(() => {
    if (!copiedMessageId) return;
    const timer = window.setTimeout(() => setCopiedMessageId(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedMessageId]);

  const openPrivacy = () => setPrivacyOpen(true);
  const closePrivacy = () => setPrivacyOpen(false);

  const beginQuestion = (question: string, retryTarget?: string, originalQuestion?: ChatUIMessage) => {
    const id = createConversationId();
    const settings = readImprovementSettings();
    const authorization = settings.automatic;
    const newQuestionAccepted = authorization && !retryTarget && rememberAutomaticQuestion(id, authorization);
    const retryAccepted = authorization && originalQuestion &&
      automaticQuestionAuthorized(originalQuestion.id, authorization) && rememberAutomaticQuestion(id, authorization);
    const automatic = Boolean(newQuestionAccepted || retryAccepted);
    automaticRequest.current = automatic && authorization
      ? { questionId: id, authorization, serverConfirmed: false }
      : null;
    setImprovementNotice("");
    const message: ChatUIMessage = {
      id,
      role: "user",
      parts: [{ type: "text", text: question }],
      ...(retryTarget && { metadata: { retryOf: retryTarget } }),
    };
    return { message, options: chatRequestOptions(settings.statistics, automatic) };
  };

  const sendQuestion = async (question: string) => {
    if (!question.trim() || busy || !hydrated || !online) return;
    if (!sendGateRef.current.tryAcquire()) return;
    setInput("");
    followOutputRef.current = true;
    setShowJump(false);
    setAnnouncement(t("Announcement.retrieving"));
    try {
      const { message, options } = beginQuestion(question.trim());
      await sendMessage(message, options);
    } catch {
      sendGateRef.current.release();
      setAnnouncement(t("Announcement.sendFailed"));
    }
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    await sendQuestion(input);
  };

  const askSuggestion = (question: string) => {
    void sendQuestion(question);
    textareaRef.current?.focus();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  };

  const handleScroll = () => {
    const container = scrollRef.current;
    if (!container) return;
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 72;
    followOutputRef.current = atBottom;
    setShowJump(!atBottom);
  };

  const jumpToBottom = () => {
    const container = scrollRef.current;
    if (!container) return;
    followOutputRef.current = true;
    setShowJump(false);
    container.scrollTo({
      top: container.scrollHeight,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };

  const retryMessage = (messageId: string) => {
    if (busy) return;
    const index = messages.findIndex((message) => message.id === messageId);
    if (index === -1) return;
    const originalQuestion = pairedQuestion(messages, index);
    const question = originalQuestion ? messageText(originalQuestion) : "";
    if (!question || !sendGateRef.current.tryAcquire()) return;
    followOutputRef.current = true;
    setAnnouncement(t("Announcement.retrying"));
    const request = beginQuestion(question, messageId, originalQuestion);
    void sendMessage(request.message, request.options).catch(() => {
      sendGateRef.current.release();
      setAnnouncement(t("Announcement.retryFailed"));
    });
  };

  const copyMessage = async (message: ChatUIMessage) => {
    const text = messageText(message);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMessageId(message.id);
      setAnnouncement(t("Announcement.copied"));
    } catch {
      setAnnouncement(t("Announcement.copyFailed"));
    }
  };

  const resetSearch = () => {
    searchReturnFocusRef.current = null;
    setSearchOpen(false);
    setSearchQuery("");
    setSearchIndex(0);
  };

  const openSearch = () => {
    const active = document.activeElement;
    searchReturnFocusRef.current = active instanceof HTMLElement ? active : textareaRef.current;
    setSearchOpen(true);
  };

  const closeSearch = () => {
    const target = searchReturnFocusRef.current ?? textareaRef.current;
    searchReturnFocusRef.current = null;
    setSearchOpen(false);
    setSearchQuery("");
    setSearchIndex(0);
    window.requestAnimationFrame(() => target?.focus());
  };

  const toggleSearch = () => {
    if (searchOpen) closeSearch();
    else openSearch();
  };

  const editQuestion = (message: ChatUIMessage) => {
    const text = messageText(message);
    if (!text) return;
    setInput(text);
    setAnnouncement(t("Announcement.questionLoaded"));
    textareaRef.current?.focus();
  };

  const goToMatch = (delta: number) => {
    if (searchMatches.length === 0) return;
    const base = Math.min(searchIndex, searchMatches.length - 1);
    const next = (base + delta + searchMatches.length) % searchMatches.length;
    setSearchIndex(next);
    const element = messageRefs.current.get(searchMatches[next]);
    element?.scrollIntoView({
      block: "center",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      goToMatch(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeSearch();
    }
  };

  const exportChat = (format: ChatExportFormat) => {
    setExportAnchorEl(null);
    if (messages.length === 0) return;
    try {
      downloadChatExport(messages, format, {
        title: t("Export.title"),
        exportedAt: t("Export.exportedAt"),
        you: t("Messages.you"),
        assistant: t("Messages.assistant"),
        retryDivider: t("Messages.retryDivider"),
        incomplete: t("Messages.incomplete"),
      });
      setAnnouncement(t("Announcement.exported", { format: t(`Export.formats.${format}`) }));
    } catch {
      setAnnouncement(t("Announcement.exportFailed"));
    }
  };

  const requestHistoryOpen = () => {
    if (busy) {
      pendingHistoryOpenRef.current = true;
      setHistoryNoticeOpen(true);
      setAnnouncement(t("Announcement.historyQueued"));
      return;
    }
    pendingHistoryOpenRef.current = false;
    setHistoryNoticeOpen(false);
    setHistoryOpen(true);
  };

  const cancelQueuedHistory = () => {
    pendingHistoryOpenRef.current = false;
    setHistoryNoticeOpen(false);
    setAnnouncement(t("Announcement.historyCancelled"));
  };

  const startNewChat = () => {
    if (busy) return;
    resetSearch();
    setHistoryOpen(false);
    setCopiedMessageId(null);
    if (messagesRef.current.length === 0) {
      textareaRef.current?.focus();
      return;
    }
    commitActiveConversation(messagesRef.current);
    const conversation = createConversation(createConversationId());
    conversationsRef.current = [conversation, ...conversationsRef.current];
    activeConversationIdRef.current = conversation.id;
    setConversations(conversationsRef.current);
    setActiveConversationId(conversation.id);
    setMessages([]);
    clearError();
    persistChat();
    setAnnouncement(t("Announcement.newChat"));
    textareaRef.current?.focus();
  };

  const switchConversation = (id: string) => {
    if (busy) return;
    resetSearch();
    setHistoryOpen(false);
    if (id === activeConversationIdRef.current) {
      textareaRef.current?.focus();
      return;
    }
    commitActiveConversation(messagesRef.current);
    persistChat();
    const next = conversationsRef.current.find((conversation) => conversation.id === id);
    if (!next) return;
    activeConversationIdRef.current = next.id;
    setActiveConversationId(next.id);
    setMessages(next.messages);
    setCopiedMessageId(null);
    setAnnouncement(t("Announcement.switched"));
    textareaRef.current?.focus();
  };

  const deleteConversation = (id: string) => {
    if (busy) return;
    if (id === activeConversationIdRef.current) resetSearch();
    const removingActive = id === activeConversationIdRef.current;
    const remaining = conversationsRef.current.filter((conversation) => conversation.id !== id);
    let nextActiveId = activeConversationIdRef.current;
    if (removingActive) {
      const next = [...remaining].sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (next) {
        nextActiveId = next.id;
        setMessages(next.messages);
      } else {
        const conversation = createConversation(createConversationId());
        remaining.push(conversation);
        nextActiveId = conversation.id;
        setMessages([]);
      }
    }
    conversationsRef.current = remaining;
    activeConversationIdRef.current = nextActiveId;
    setConversations(remaining);
    setActiveConversationId(nextActiveId);
    persistChat();
    setAnnouncement(t("Announcement.deleted"));
  };

  const renameConversation = (id: string, title: string) => {
    const trimmed = title.trim().slice(0, 120);
    conversationsRef.current = conversationsRef.current.map((conversation) =>
      conversation.id === id
        ? { ...conversation, title: trimmed || titleFromMessages(conversation.messages, "") }
        : conversation,
    );
    setConversations(conversationsRef.current);
    persistChat();
    setAnnouncement(t("Announcement.renamed"));
  };

  const clearAllConversations = () => {
    if (busy) return;
    resetSearch();
    try {
      void removeBrowserChatHistory(window.localStorage).catch(() => setStorageWarning(true));
      clearLocalImprovementNotes();
    } catch {
      setStorageWarning(true);
    }
    const conversation = createConversation(createConversationId());
    conversationsRef.current = [conversation];
    activeConversationIdRef.current = conversation.id;
    setConversations([conversation]);
    setActiveConversationId(conversation.id);
    setMessages([]);
    setCopiedMessageId(null);
    clearError();
    setHistoryOpen(false);
    setAnnouncement(t("Announcement.cleared"));
    setImprovementNotice(t("Improvement.historyCleared"));
    textareaRef.current?.focus();
  };

  const remoteDegraded = health?.remoteReferences?.outcome === "degraded" || health?.remoteReferences?.outcome === "failed";
  const syncInterrupted = health?.referenceSync?.status === "interrupted";
  const modelLabel = health ? t(`Health.${health.modelMode}`) : t("Health.checking");
  const healthLabel = syncInterrupted ? t("Health.syncIncomplete") : remoteDegraded ? t("Health.remoteDegraded") : modelLabel;
  const healthDetail = syncInterrupted
    ? `${modelLabel} · ${healthLabel} — ${t("Health.syncIncompleteDetail")}`
    : remoteDegraded
      ? `${modelLabel} · ${healthLabel} — ${t("Health.remoteDegradedDetail")}`
      : healthLabel;

  return (
    <Box
      className="portal"
      sx={{
        display: "flex",
        flexDirection: "column",
        height: "100dvh",
        overflow: "hidden",
        bgcolor: "background.default",
      }}
    >
      <Box className="skip-links">
        <MuiLink href="#portal-main" className="skip-link">{t("A11y.skipToContent")}</MuiLink>
        <MuiLink href="#portal-composer" className="skip-link">{t("A11y.skipToComposer")}</MuiLink>
      </Box>
      <Box
        component="nav"
        aria-label={t("Nav.otherPortals")}
        sx={{
          display: "flex",
          justifyContent: "flex-end",
          minHeight: 36,
          px: { xs: 1.25, sm: 2.5, md: 5 },
          borderBottom: 1,
          borderColor: "divider",
          bgcolor: "action.hover",
        }}
      >
        <MuiLink href="https://classic.samuelcheston.com" underline="hover" color="text.secondary" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, fontSize: 11 }}>
          {t("Nav.classicPortal")} <NorthEastRounded sx={{ fontSize: 14 }} />
        </MuiLink>
      </Box>

      <AppBar
        component="header"
        position="static"
        elevation={0}
        color="inherit"
        sx={{ minHeight: { xs: 66, sm: 76 }, justifyContent: "center", px: { xs: 1.5, sm: 2.5, md: 5 }, borderBottom: 1, borderColor: "divider", bgcolor: "background.default" }}
      >
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: { xs: 1, sm: 2.5 } }}>
          <MuiLink href="/" underline="none" color="inherit" aria-label={t("Header.home")} sx={{ display: "inline-flex", alignItems: "center", gap: { xs: 1, sm: 1.5 }, minWidth: 0, borderRadius: 2 }}>
            <Box className="brand-mark" sx={{ width: { xs: 34, sm: 40 }, height: { xs: 34, sm: 40 }, color: "primary.main", flex: "none" }}>
              <PortalMark width="100%" height="100%" />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="strong" sx={{ display: "block", fontSize: { xs: 14, sm: 17 }, fontWeight: 600, letterSpacing: "0.02em", lineHeight: 1.2 }}>
                {t("Header.brand")}
              </Typography>
              <Typography sx={{ display: { xs: "none", sm: "block" }, mt: 0.5, color: "text.secondary", fontSize: 9, letterSpacing: "0.13em", lineHeight: 1.25 }}>
                {t("Header.brandCaption")}
              </Typography>
            </Box>
          </MuiLink>

          <Stack direction="row" sx={{ alignItems: "center", gap: { xs: 0.25, sm: 1 } }}>
            <Tooltip title={t("History.open")}>
              <IconButton
                onClick={requestHistoryOpen}
                disabled={!hydrated}
                aria-label={t("History.open")}
                sx={{ width: { xs: 40, sm: 44 }, height: { xs: 40, sm: 44 }, color: conversations.length > 1 ? "primary.main" : "text.secondary" }}
              >
                <HistoryRounded />
              </IconButton>
            </Tooltip>
            <LanguageSwitcher />
            <Tooltip title={healthDetail}>
              <Box
                component="span"
                role="status"
                aria-label={healthLabel}
                sx={{ display: "inline-flex", alignItems: "center", gap: 0.75, px: 0.75, color: "text.secondary", fontSize: 12, whiteSpace: "nowrap" }}
              >
                <Box
                  className="status-dot"
                  sx={{
                    width: 7,
                    height: 7,
                    flex: "none",
                    borderRadius: "50%",
                    bgcolor: health?.modelMode === "unconfigured"
                      ? "error.main"
                      : remoteDegraded ? "warning.main" : "primary.main",
                  }}
                />
                <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>{healthLabel}</Box>
              </Box>
            </Tooltip>

            {hydrated && messages.length > 0 && (
              <Button
                type="button"
                variant="text"
                color="primary"
                startIcon={<DownloadRounded />}
                endIcon={<ArrowDropDownRounded sx={{ display: { xs: "none", sm: "inline" } }} />}
                onClick={(event) => setExportAnchorEl(event.currentTarget)}
                aria-label={t("Chat.exportAria")}
                aria-haspopup="menu"
                aria-expanded={Boolean(exportAnchorEl)}
                aria-controls={exportAnchorEl ? "chat-export-menu" : undefined}
                sx={{ display: { xs: "none", sm: "inline-flex" }, minWidth: 0, minHeight: 40, px: { xs: 0, sm: 1.5 } }}
              >
                <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
                  {t("Chat.export")}
                </Box>
              </Button>
            )}

            {messages.length > 0 && (
              <Button
                type="button"
                variant="text"
                color="primary"
                startIcon={<AddCommentRounded />}
                onClick={startNewChat}
                disabled={busy}
                aria-label={t("Chat.newAria")}
                sx={{ display: { xs: "none", sm: "inline-flex" }, minWidth: 0, minHeight: 40, px: { xs: 0, sm: 1.75 } }}
              >
                <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
                  {t("Chat.new")}
                </Box>
              </Button>
            )}

            <Tooltip title={t("Privacy.tooltip")}>
              <IconButton onClick={openPrivacy} aria-label={t("Privacy.open")} sx={{ display: { xs: "none", sm: "inline-flex" }, width: { xs: 40, sm: 44 }, height: { xs: 40, sm: 44 }, color: "primary.main" }}>
                <ShieldRounded />
              </IconButton>
            </Tooltip>

            <IconButton
              onClick={(event) => setMobileMenuAnchorEl(event.currentTarget)}
              aria-label={t("Header.more")}
              aria-haspopup="menu"
              aria-expanded={Boolean(mobileMenuAnchorEl)}
              aria-controls={mobileMenuAnchorEl ? "mobile-actions-menu" : undefined}
              sx={{ display: { xs: "inline-flex", sm: "none" }, width: 40, height: 40, color: "text.secondary" }}
            >
              <MoreVertRounded />
            </IconButton>
          </Stack>
        </Stack>
      </AppBar>

      <Menu
        id="mobile-actions-menu"
        anchorEl={mobileMenuAnchorEl}
        open={Boolean(mobileMenuAnchorEl)}
        onClose={() => setMobileMenuAnchorEl(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        {messages.length > 0 && (
          <MenuItem
            onClick={() => { setMobileMenuAnchorEl(null); startNewChat(); }}
            disabled={busy}
          >
            <ListItemIcon sx={{ minWidth: 32, color: "primary.main" }}><AddCommentRounded fontSize="small" /></ListItemIcon>
            <ListItemText>{t("Chat.new")}</ListItemText>
          </MenuItem>
        )}
        {messages.length > 0 && (
          <MenuItem onClick={() => { setMobileMenuAnchorEl(null); exportChat("markdown"); }}>
            <ListItemIcon sx={{ minWidth: 32, color: "primary.main" }}><DescriptionRounded fontSize="small" /></ListItemIcon>
            <ListItemText>{t("Export.formats.markdown")}</ListItemText>
          </MenuItem>
        )}
        {messages.length > 0 && (
          <MenuItem onClick={() => { setMobileMenuAnchorEl(null); exportChat("json"); }}>
            <ListItemIcon sx={{ minWidth: 32, color: "primary.main" }}><DataObjectRounded fontSize="small" /></ListItemIcon>
            <ListItemText>{t("Export.formats.json")}</ListItemText>
          </MenuItem>
        )}
        {messages.length > 0 && <Divider />}
        <MenuItem onClick={() => { setMobileMenuAnchorEl(null); openPrivacy(); }}>
          <ListItemIcon sx={{ minWidth: 32, color: "primary.main" }}><ShieldRounded fontSize="small" /></ListItemIcon>
          <ListItemText>{t("Privacy.tooltip")}</ListItemText>
        </MenuItem>
      </Menu>

      {searchOpen && (
        <Box
          component="section"
          aria-label={t("Search.label")}
          sx={{ flex: "0 0 auto", px: { xs: 1.5, sm: 2.5, md: 5 }, py: 1, borderBottom: 1, borderColor: "divider", bgcolor: "background.default" }}
        >
          <Stack direction="row" sx={{ width: "min(840px, 100%)", mx: "auto", alignItems: "center", gap: 0.75 }}>
            <TextField
              autoFocus
              inputRef={searchInputRef}
              size="small"
              fullWidth
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setSearchIndex(0);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder={t("Search.placeholder")}
              slotProps={{ htmlInput: { maxLength: 200, "aria-label": t("Search.inputLabel") } }}
            />
            <Typography
              component="span"
              role="status"
              aria-live="polite"
              sx={{ minWidth: 72, textAlign: "center", color: "text.secondary", fontSize: 12, whiteSpace: "nowrap" }}
            >
              {searchQuery.trim()
                ? searchMatches.length
                  ? t("Search.position", { current: Math.min(searchIndex, searchMatches.length - 1) + 1, total: searchMatches.length })
                  : t("Search.noResults")
                : ""}
            </Typography>
            <IconButton size="small" onClick={() => goToMatch(-1)} disabled={searchMatches.length === 0} aria-label={t("Search.previous")}>
              <KeyboardArrowUpRounded fontSize="small" />
            </IconButton>
            <IconButton size="small" onClick={() => goToMatch(1)} disabled={searchMatches.length === 0} aria-label={t("Search.next")}>
              <KeyboardArrowDownRounded fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              aria-label={t("Search.close")}
              onClick={closeSearch}
            >
              <CloseRounded fontSize="small" />
            </IconButton>
          </Stack>
        </Box>
      )}

      <Box
        component="main"
        id="portal-main"
        tabIndex={-1}
        ref={scrollRef}
        onScroll={handleScroll}
        aria-busy={busy}
        aria-label={messages.length ? t("Main.history") : t("Main.welcome")}
        sx={{ position: "relative", flex: "1 1 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", bgcolor: "background.default" }}
      >
        <Box
          sx={{
            width: "min(840px, 100%)",
            minHeight: "100%",
            mx: "auto",
            px: { xs: 2, sm: 3, md: 5 },
            py: { xs: 2.5, sm: 3.5 },
            pb: 3.5,
            ...(messages.length === 0
              ? { display: "grid", justifyItems: "center", alignItems: "safe center" }
              : {}),
          }}
        >
          {!hydrated ? (
            <Stack spacing={1.5} role="status" sx={{ minHeight: 260, alignItems: "center" }}>
              <CircularProgress color="primary" size={30} />
              <Typography color="text.secondary">{t("Loading.preparing")}</Typography>
            </Stack>
          ) : messages.length === 0 ? (
            <Box sx={{ width: "min(840px, 100%)", textAlign: "center" }}>
              <Avatar sx={{ width: { xs: 44, sm: 48 }, height: { xs: 44, sm: 48 }, mx: "auto", mb: { xs: 1.5, sm: 1.75 }, borderRadius: "12px", bgcolor: "secondary.main", color: "primary.main" }}>
                <Box sx={{ width: { xs: 32, sm: 35 }, height: { xs: 32, sm: 35 } }}>
                  <PortalMark width="100%" height="100%" />
                </Box>
              </Avatar>
              <Typography color="primary.dark" sx={{ mb: 1, fontSize: 10, fontWeight: 700, letterSpacing: "0.17em" }}>
                {t("Welcome.eyebrow")}
              </Typography>
              <Typography component="h1" sx={{ fontFamily: '"Iowan Old Style", "Palatino Linotype", "Noto Serif SC", "Songti SC", Georgia, serif', fontSize: { xs: "clamp(30px, 8.5vw, 44px)", sm: "clamp(40px, 5vw, 58px)" }, fontWeight: 500, lineHeight: 1.16, letterSpacing: "-0.035em" }}>
                {t("Welcome.title")}
              </Typography>
              <Typography color="text.secondary" sx={{ maxWidth: 620, mx: "auto", mt: { xs: 1.5, sm: 2.25 }, fontSize: { xs: 14.5, sm: 16 }, lineHeight: { xs: 1.65, sm: 1.75 } }}>
                {t("Welcome.description")}
              </Typography>
              <MuiLink
                href="https://classic.samuelcheston.com"
                target="_blank"
                rel="noreferrer"
                underline="hover"
                sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, mt: 1.25, fontSize: 12.5, fontWeight: 600 }}
              >
                {t("Welcome.classicLink")} <NorthEastRounded sx={{ fontSize: 14 }} />
              </MuiLink>

              <Box component="section" aria-label={t("Suggestions.label")} sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))" }, gap: { xs: 1, sm: 1.25 }, mt: { xs: 2, sm: 3 }, textAlign: "left" }}>
                {SUGGESTION_IDS.map((id, index) => {
                  const PromptIcon = PROMPT_ICONS[index];
                  return (
                    <Card key={id} className="prompt-card" variant="outlined" sx={{ minWidth: 0, borderColor: "divider", bgcolor: "background.paper", transition: "border-color 160ms ease, background 160ms ease", "&:hover": { borderColor: "primary.main" } }}>
                      <CardActionArea onClick={() => askSuggestion(t(`Suggestions.${id}.prompt`))} sx={{ display: "flex", alignItems: { xs: "center", sm: "flex-start" }, gap: { xs: 1, sm: 1.25 }, p: { xs: 1.25, sm: 1.75 }, height: "100%", "&:hover": { bgcolor: "action.hover" } }}>
                        <Avatar sx={{ width: { xs: 32, sm: 40 }, height: { xs: 32, sm: 40 }, borderRadius: "10px", bgcolor: "secondary.main", color: "secondary.contrastText", flex: "none" }}>
                          <PromptIcon sx={{ fontSize: { xs: 18, sm: 22 } }} />
                        </Avatar>
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Typography component="strong" sx={{ display: "block", pr: { xs: 1.5, sm: 2 }, fontSize: { xs: 13, sm: 15 }, fontWeight: 600, lineHeight: 1.35, overflowWrap: "anywhere" }}>
                            {t(`Suggestions.${id}.title`)}
                          </Typography>
                          <Typography color="text.secondary" sx={{ display: { xs: "none", sm: "block" }, mt: 0.75, fontSize: 13, lineHeight: 1.6 }}>
                            {t(`Suggestions.${id}.description`)}
                          </Typography>
                        </Box>
                        <ArrowUpwardRounded sx={{ position: "absolute", top: { xs: "50%", sm: 2 }, right: { xs: 1.25, sm: 2.5 }, color: "text.disabled", fontSize: 17, transform: { xs: "translateY(-50%) rotate(45deg)", sm: "rotate(45deg)" } }} />
                      </CardActionArea>
                    </Card>
                  );
                })}
              </Box>
            </Box>
          ) : (
            <Box role="log" aria-label={t("Messages.content")} aria-live="off" onDragStart={(event) => event.preventDefault()} sx={{ display: "grid", gap: { xs: 3.125, sm: 3.75 } }}>
              <Stack direction="row" sx={{ pb: 1.75, borderBottom: 1, borderColor: "divider", color: "text.disabled", fontSize: 11, justifyContent: "space-between", alignItems: "center", gap: 1 }}>
                <Typography color="text.secondary" sx={{ fontWeight: 600 }}>{t("Messages.current")}</Typography>
                <Stack direction="row" sx={{ alignItems: "center", gap: 0.5 }}>
                  <Typography>{t("Messages.questionCount", { count: messages.filter((message) => message.role === "user").length })}</Typography>
                  <Button
                    size="small"
                    variant="text"
                    startIcon={<SearchRounded fontSize="small" />}
                    onClick={toggleSearch}
                    aria-label={t("Search.open")}
                    aria-keyshortcuts="Control+K Meta+K"
                    sx={{ minHeight: { xs: 40, sm: 32 }, px: 1 }}
                  >
                    <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>{t("Search.open")}</Box>
                  </Button>
                </Stack>
              </Stack>

              {visibleMessages.map((message) => {
                const text = messageText(message);
                const isRetry = Boolean(message.metadata?.retryOf);
                const isStreamingMessage = busy && message === visibleMessages.at(-1);
                const experimental = isPyBotExperiment(message);
                const displayState = getAssistantDisplayState({ text, isStreaming: isStreamingMessage });
                if (isRetry) {
                  return (
                    <Divider key={message.id} sx={{ my: -1, color: "text.disabled", fontSize: 11 }}>
                      <Typography variant="caption">{t("Messages.retryDivider")}</Typography>
                    </Divider>
                  );
                }
                return (
                  <Box
                    component="article"
                    key={message.role === "assistant" && displayState === "streaming" ? "pending-answer" : message.id}
                    ref={(element: HTMLElement | null) => {
                      if (element) messageRefs.current.set(message.id, element);
                      else messageRefs.current.delete(message.id);
                    }}
                    aria-label={message.role === "user" ? t("Messages.userQuestion") : t("Messages.assistantAnswer")}
                    sx={{
                      minWidth: 0,
                      ...(activeSearchId === message.id
                        ? { outline: "2px solid", outlineColor: "primary.main", outlineOffset: "6px", borderRadius: 1 }
                        : {}),
                    }}
                  >
                    <Stack direction={message.role === "user" ? "row-reverse" : "row"} sx={{ mb: 1.25, color: "text.secondary", fontSize: 12, fontWeight: 600, alignItems: "center", gap: 1.25 }}>
                      <Avatar sx={{ width: 30, height: 30, borderRadius: "8px", border: 1, borderColor: "divider", bgcolor: "background.paper", color: "primary.main", fontSize: 11 }}>
                        {message.role === "user" ? t("Messages.you") : <PortalMark width={23} height={23} />}
                      </Avatar>
                      <Typography color="text.secondary" sx={{ fontSize: 12, fontWeight: 600 }}>
                        {message.role === "user" ? t("Messages.you") : t("Messages.assistant")}
                      </Typography>
                    </Stack>

                    {message.role === "assistant" ? (
                      <Box sx={{ pl: { xs: 0, sm: 5 } }}>
                        {experimental ? (
                          <PyBotOutput message={message} text={text} chinese={locale.startsWith("zh")} />
                        ) : (
                          <>
                            {displayState === "content" ? (
                              <MarkdownMessage text={text} />
                            ) : displayState === "streaming" ? (
                              <AnswerPending messages={visibleMessages} />
                            ) : (
                              <Typography color="text.secondary" sx={{ fontSize: 14, lineHeight: 1.7 }}>
                                {t("Messages.emptyAnswer")}
                              </Typography>
                            )}
                            <PyBotProcess message={message} chinese={locale.startsWith("zh")} />
                          </>
                        )}
                        {message.metadata?.interrupted && (
                          <Chip size="small" color="warning" variant="outlined" label={t("Messages.incomplete")} sx={{ mt: 1.5 }} />
                        )}
                        {(experimental || hasPyBotProcess(message) || displayState !== "streaming") && (
                          <Stack component="div" direction="row" sx={{ mt: 1.5, flexWrap: "wrap", gap: 0.5, "& .MuiButton-root": { minHeight: { xs: 40, sm: 36 } } }} aria-label={t("Messages.actions")}>
                            {text && (
                              <Button size="small" variant="text" startIcon={copiedMessageId === message.id ? <CheckRounded /> : <ContentCopyRounded />} onClick={() => void copyMessage(message)}>
                                  {copiedMessageId === message.id ? t("Messages.copied") : t("Messages.copy")}
                              </Button>
                            )}
                            {!busy && (
                              <Button size="small" variant="text" startIcon={<ReplayRounded />} onClick={() => retryMessage(message.id)}>
                                {t("Messages.retry")}
                              </Button>
                            )}
                            {!busy && displayState === "content" && !message.metadata?.interrupted && (
                              <AnswerFeedback
                                key={`${activeConversationId}:${message.id}:${improvement.manual}`}
                                messages={messages}
                                answerId={message.id}
                                answerKey={`${activeConversationId}:${message.id}`}
                                enabled={improvement.manual}
                                onNotice={setImprovementNotice}
                              />
                            )}
                          </Stack>
                        )}
                      </Box>
                    ) : (
                      <>
                        <Paper elevation={0} sx={{ maxWidth: { xs: "90%", sm: "min(82%, 650px)" }, ml: "auto", px: { xs: 1.75, sm: 2 }, py: 1.5, borderRadius: "18px 18px 5px 18px", bgcolor: "secondary.main", color: "secondary.contrastText", "& ::selection": { bgcolor: "primary.main", color: "primary.contrastText" } }}>
                          <Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{text}</Typography>
                        </Paper>
                        <Stack
                          component="div"
                          direction="row"
                          sx={{ mt: 1, flexWrap: "wrap", gap: 0.5, justifyContent: "flex-end", "& .MuiButton-root": { minHeight: { xs: 40, sm: 36 } } }}
                          aria-label={t("Messages.actions")}
                        >
                          <Button
                            size="small"
                            variant="text"
                            startIcon={copiedMessageId === message.id ? <CheckRounded /> : <ContentCopyRounded />}
                            onClick={() => void copyMessage(message)}
                          >
                            {copiedMessageId === message.id ? t("Messages.copied") : t("Messages.copy")}
                          </Button>
                          {!busy && (
                            <Button size="small" variant="text" startIcon={<EditRounded />} onClick={() => editQuestion(message)}>
                              {t("Messages.edit")}
                            </Button>
                          )}
                        </Stack>
                      </>
                    )}
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>

        {showJump && (
          <Fab
            variant="extended"
            size="small"
            color="primary"
            onClick={jumpToBottom}
            sx={{ position: "sticky", bottom: 14, zIndex: 1, mx: "auto", mt: -7, borderRadius: 2 }}
          >
            <ArrowDownwardRounded sx={{ mr: 1 }} />
            {t("Messages.jump")}
          </Fab>
        )}
      </Box>

      <Box component="section" aria-label={t("Composer.label")} sx={{ flex: "0 0 auto", px: { xs: 1.25, sm: 2.5, md: 5 }, pb: "max(12px, env(safe-area-inset-bottom))", bgcolor: "background.default" }}>
        <Box sx={{ width: "min(800px, 100%)", mx: "auto" }}>
          {!online && (
            <Alert severity="warning" sx={{ mb: 1.125 }}>
              {t("Composer.offline")}
            </Alert>
          )}
          {error && (
            <Alert
              severity="error"
              sx={{ mb: 1.125 }}
              action={
                <Stack direction="row" sx={{ alignItems: "center" }}>
                  <Button color="inherit" size="small" onClick={() => retryMessage(messages.at(-1)?.id || "")}>{t("Composer.errorRetry")}</Button>
                  <IconButton color="inherit" size="small" onClick={clearError} aria-label={t("Composer.dismissError")}><CloseRounded fontSize="small" /></IconButton>
                </Stack>
              }
            >
              {safeErrorMessage(error, t("Composer.generationFailed"))}
            </Alert>
          )}
          {storageWarning && (
            <Alert severity="info" sx={{ mb: 1.125 }}>
              {t("Composer.storageWarning")}
            </Alert>
          )}

          <Paper
            component="form"
            ref={formRef}
            onSubmit={submit}
            className="composer"
            elevation={0}
            sx={{
              px: { xs: 1.5, sm: 2 },
              pt: { xs: 1.25, sm: 1.5 },
              pb: { xs: 1, sm: 1.125 },
              borderRadius: { xs: "17px", sm: "20px" },
              border: 1,
              borderColor: "divider",
              bgcolor: "background.paper",
              boxShadow: (theme) => theme.palette.mode === "dark" ? "0 12px 34px rgba(0, 0, 0, 0.22)" : "0 12px 34px rgba(33, 48, 39, 0.07)",
              "&:focus-within": { borderColor: "primary.main", boxShadow: (theme) => `0 0 0 3px ${theme.palette.secondary.main}, ${theme.palette.mode === "dark" ? "0 12px 34px rgba(0, 0, 0, 0.22)" : "0 12px 34px rgba(33, 48, 39, 0.07)"}` },
            }}
          >
            <TextField
              fullWidth
              multiline
              minRows={1}
              maxRows={5}
              variant="standard"
              inputRef={textareaRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={t("Composer.placeholder")}
              disabled={!hydrated}
              slotProps={{ htmlInput: { id: "portal-composer", maxLength: 4_000, onKeyDown: handleKeyDown, "aria-label": t("Composer.inputLabel"), "aria-keyshortcuts": "/" } }}
              sx={{
                "& .MuiInputBase-root": {
                  px: 0,
                  py: 0.5,
                  fontSize: { xs: 16, sm: 15 },
                  lineHeight: 1.65,
                  "&::before": { borderBottom: 0 },
                  "&::after": { borderBottom: 0 },
                  "&:hover:not(.Mui-disabled)::before": { borderBottom: 0 },
                },
                "& textarea": { minHeight: "34px !important", maxHeight: 160, overflowY: "auto" },
              }}
            />

            <Stack direction="row" sx={{ mt: 0.875, alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: 1 }}>
              <Stack direction="row" sx={{ mr: "auto", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
                {modelCatalog?.selectable && (
                  <Select
                    size="small"
                    value={answerModel}
                    onChange={(event) => selectAnswerModel(event.target.value)}
                    aria-label={t("Composer.modelLabel")}
                    title={t("Composer.modelHint")}
                    sx={{ minWidth: { xs: 150, sm: 190 }, maxWidth: "100%", "& .MuiSelect-select": { py: 0.5, fontSize: 13 } }}
                  >
                    <MenuItem value="">{t("Composer.modelDefault")}</MenuItem>
                    {modelCatalog.models.map((model) => (
                      <MenuItem key={model} value={model}>{modelLabels[model] ? t(modelLabels[model]) : model}</MenuItem>
                    ))}
                  </Select>
                )}
                {improvement.automatic && (
                  <Button type="button" size="small" onClick={openPrivacy}>
                    {t("Improvement.autoOn")}
                  </Button>
                )}
                {(health?.answerRouting?.thinkingSwitchable || health?.answerRouting?.pyBotEnabled) && (
                  <Button
                    type="button"
                    size="small"
                    variant={deepThinking ? "contained" : "outlined"}
                    aria-pressed={deepThinking}
                    title={t("Composer.deepThinkingHint")}
                    onClick={() => setDeepThinking((current) => !current)}
                  >
                    {t("Composer.deepThinking")}
                  </Button>
                )}
              </Stack>
              <Stack direction="row" sx={{ alignItems: "center", gap: 1.25 }}>
                {input.length > 3_500 && <Typography color="error" sx={{ fontSize: 10 }}>{input.length}/4000</Typography>}
                {busy ? (
                  <IconButton
                    color="error"
                    aria-label={t("Composer.stop")}
                    onClick={() => {
                      sendGateRef.current.release();
                      stop();
                      setAnnouncement(t("Composer.stopAnnouncement"));
                    }}
                    sx={{ width: 44, height: 44 }}
                  >
                    <StopRounded />
                  </IconButton>
                ) : (
                  <Button
                    type="submit"
                    className="send-button"
                    variant="contained"
                    color="primary"
                    disabled={!input.trim() || !hydrated || !online}
                    aria-label={t("Composer.send")}
                    sx={{ width: 44, height: 44, minWidth: 44, p: 0, borderRadius: "12px" }}
                  >
                    <ArrowUpwardRounded />
                  </Button>
                )}
              </Stack>
            </Stack>
          </Paper>

          {improvementNotice && (
            <Alert severity="info" role="status" sx={{ mt: 1 }} onClose={() => setImprovementNotice("")}>
              {improvementNotice}
            </Alert>
          )}
          <Stack direction={{ xs: "column", sm: "row" }} sx={{ px: 0.875, pt: 1, color: "text.disabled", alignItems: "center", justifyContent: "flex-end", gap: 1.5 }}>
            <Typography variant="caption" sx={{ display: { xs: "none", sm: "block" }, whiteSpace: "nowrap", fontSize: 10 }}>{t("Composer.keyboardHint")}</Typography>
          </Stack>
        </Box>
      </Box>

      <Box component="p" className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</Box>
      <Snackbar
        open={historyNoticeOpen}
        autoHideDuration={8000}
        onClose={() => setHistoryNoticeOpen(false)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        message={t("History.queued")}
        action={
          <Button color="inherit" size="small" onClick={cancelQueuedHistory}>
            {t("History.cancelQueue")}
          </Button>
        }
        slotProps={{ root: { role: "status", "aria-live": "polite" } }}
      />
      <ChatHistoryDrawer
        open={historyOpen}
        conversations={conversations}
        activeId={activeConversationId}
        busy={busy}
        onClose={() => setHistoryOpen(false)}
        onSelect={switchConversation}
        onNew={startNewChat}
        onDelete={deleteConversation}
        onRename={renameConversation}
        onClearAll={clearAllConversations}
      />
      <PrivacyDialog open={privacyOpen} onClose={closePrivacy} />
      <Menu
        id="chat-export-menu"
        anchorEl={exportAnchorEl}
        open={Boolean(exportAnchorEl)}
        onClose={() => setExportAnchorEl(null)}
        slotProps={{ list: { "aria-label": t("Chat.exportAria") } }}
      >
        <MenuItem onClick={() => exportChat("markdown")} sx={{ gap: 1.5, py: 1.25 }}>
          <ListItemIcon sx={{ minWidth: 32, color: "primary.main" }}><DescriptionRounded fontSize="small" /></ListItemIcon>
          <ListItemText
            primary={t("Export.formats.markdown")}
            secondary={t("Export.markdownDescription")}
            slotProps={{ secondary: { sx: { mt: 0.25, fontSize: 11 } } }}
          />
        </MenuItem>
        <MenuItem onClick={() => exportChat("json")} sx={{ gap: 1.5, py: 1.25 }}>
          <ListItemIcon sx={{ minWidth: 32, color: "primary.main" }}><DataObjectRounded fontSize="small" /></ListItemIcon>
          <ListItemText
            primary={t("Export.formats.json")}
            secondary={t("Export.jsonDescription")}
            slotProps={{ secondary: { sx: { mt: 0.25, fontSize: 11 } } }}
          />
        </MenuItem>
      </Menu>
    </Box>
  );
}
