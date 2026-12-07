






import { isWorkerReply, peerTargetLabel, type PeerNotice } from "../peer-types.js";
import { clampActivity, formatWakeReportBody, TOOL_RESULT_SUMMARY_MAX_ROWS } from "../report-clamp.js";
import type { TodoItem } from "../todo-reconciler.js";
import type { TerminalWorkerStatus } from "../types.js";
import type { SettledWorkerNotice } from "../wake-bus.js";
import {
  buildDispatcherPolicySection,
  buildPeerWakeInstructionsBlock,
  buildStandingRulesBlock,
  buildWakeInstructionsBlock,
  buildWorkerReplyWakeInstructionsBlock,
  EMPTY_LEDGER_LINE,
  PEER_ROSTER_EMPTY_LINE,
  PEER_ROSTER_EMPTY_LINE_ZH,
  PEER_ROSTER_FRESHNESS_LINE,
  PEER_ROSTER_FRESHNESS_LINE_ZH,
  PEER_ROSTER_INTRO,
  PEER_ROSTER_INTRO_ZH,
  PEER_ROSTER_SECTION_HEADING,
  PEER_ROSTER_SECTION_HEADING_ZH,
  PEER_ROSTER_SUPERSEDE_LINE,
  PEER_ROSTER_SUPERSEDE_LINE_ZH,
  PEER_WAKE_SECTION_HEADINGS,
  PEER_WAKE_SECTION_HEADINGS_ZH,
  REMINDER_SECTION_HEADINGS,
  REMINDER_SECTION_HEADINGS_ZH,
  WAKE_RE_PRESENTED_HEADING,
  WAKE_RE_PRESENTED_HEADING_ZH,
  WAKE_RE_PRESENTED_INTRO,
  WAKE_RE_PRESENTED_INTRO_ZH,
  WAKE_SECTION_HEADINGS,
  WAKE_SECTION_HEADINGS_ZH,
  type DispatcherOrigin,
  type PolicyLanguage,
} from "./prompts.js";
import {
  ledgerRowSignature,
  rememberReminderSignatures,
  reminderSignaturesForSession,
  sharedReminderDeltaStore,
  type ReminderDeltaStore,
} from "./reminder-delta.js";





export interface WakeNotice {
  readonly workerId: string;
  readonly title: string;
  readonly status: TerminalWorkerStatus;
  readonly report: string;
  readonly transcriptRef: string | null;
}







export interface RePresentedNotice {
  readonly todoId: string;
  readonly workerId: string;
  readonly title: string;
  readonly status: TerminalWorkerStatus;
  readonly report: string;
  readonly transcriptRef: string | null;
  





  readonly redriveAttempts?: number;
  





  readonly stub?: boolean;
}












export function assembleSessionPolicy(
  enabled: boolean,
  origin: DispatcherOrigin = "user",
  generation = 2,
  language: PolicyLanguage = "en",
): string {
  if (!enabled) return "";
  return buildDispatcherPolicySection(origin, generation, language);
}


export function formatLedgerLine(todo: TodoItem): string {
  const base = `- ${todo.id} · ${todo.status} · ${todo.title}`;
  
  
  
  
  if (todo.disposition === null || todo.disposition === "delivered") {
    return base;
  }
  return `${base} (${todo.dispositionReason ?? todo.disposition})`;
}






const LEDGER_SUMMARY_STATUS_ORDER = [
  "pending",
  "in_progress",
  "completed",
  "cancelled",
  "lost",
] as const;










function renderReminderLedger(
  todos: readonly TodoItem[],
  language: PolicyLanguage,
  sessionKey: string | undefined,
  store: ReminderDeltaStore,
): string[] {
  if (sessionKey === undefined) {
    return todos.length === 0
      ? [`- ${EMPTY_LEDGER_LINE}`]
      : todos.map(formatLedgerLine);
  }

  const previous = reminderSignaturesForSession(sessionKey, store);
  if (previous === undefined) {
    rememberReminderSignatures(todos, sessionKey, store);
    return todos.length === 0
      ? [`- ${EMPTY_LEDGER_LINE}`]
      : todos.map(formatLedgerLine);
  }

  if (todos.length === 0) {
    rememberReminderSignatures(todos, sessionKey, store);
    return [`- ${EMPTY_LEDGER_LINE}`];
  }

  const changed: TodoItem[] = [];
  const unchanged: TodoItem[] = [];
  for (const todo of todos) {
    if (previous.get(todo.id) === ledgerRowSignature(todo)) {
      unchanged.push(todo);
    } else {
      changed.push(todo);
    }
  }
  rememberReminderSignatures(todos, sessionKey, store);
  return [
    ...changed.map(formatLedgerLine),
    ...renderUnchangedLedgerSummary(unchanged, language),
  ];
}


function renderUnchangedLedgerSummary(
  todos: readonly TodoItem[],
  language: PolicyLanguage,
): string[] {
  const lines: string[] = [];
  for (const status of LEDGER_SUMMARY_STATUS_ORDER) {
    const entries = todos
      .filter((todo) => todo.status === status)
      .map(formatLedgerSummaryEntry);
    if (entries.length === 0) continue;
    lines.push(
      language === "zh"
        ? `- ${status}（未变）：${entries.join("、")}`
        : `- ${status} (unchanged): ${entries.join(", ")}`,
    );
  }
  return lines;
}






function formatLedgerSummaryEntry(todo: TodoItem): string {
  if (todo.status === "lost") {
    const reason = todo.dispositionReason ?? todo.disposition ?? "lost";
    return `${todo.id} (${reason})`;
  }
  if (todo.disposition !== null && todo.disposition !== "delivered") {
    return `${todo.id} (${todo.dispositionReason ?? todo.disposition})`;
  }
  return todo.id;
}



































export function assembleTurnReminder(
  todos: readonly TodoItem[],
  peers?: PeerRosterSnapshot | null,
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
  sessionKey?: string,
  deltaStore: ReminderDeltaStore = sharedReminderDeltaStore,
): string {
  const headings =
    language === "zh" ? REMINDER_SECTION_HEADINGS_ZH : REMINDER_SECTION_HEADINGS;
  const ledgerLines = renderReminderLedger(
    todos,
    language,
    sessionKey,
    deltaStore,
  );
  const sections: string[] = [
    headings[0],
    ...ledgerLines,
    "",
    buildStandingRulesBlock(language, origin),
  ];
  const roster = renderPeerRoster(peers, language);
  if (roster !== null) {
    sections.push("");
    sections.push(roster);
  } else if (peers === null) {
    
    
    
    
    sections.push("");
    sections.push(
      language === "zh" ? PEER_ROSTER_SUPERSEDE_LINE_ZH : PEER_ROSTER_SUPERSEDE_LINE,
    );
  } else if (peers !== undefined) {
    
    
    
    
    sections.push("");
    sections.push(
      language === "zh" ? PEER_ROSTER_SECTION_HEADING_ZH : PEER_ROSTER_SECTION_HEADING,
    );
    sections.push("");
    sections.push(
      language === "zh" ? PEER_ROSTER_EMPTY_LINE_ZH : PEER_ROSTER_EMPTY_LINE,
    );
  }
  
  
  return sections.join("\n");
}








export type PeerLiveness = "working" | "waiting" | "approval" | "idle";


export const PEER_LIVENESS_STATES: readonly PeerLiveness[] = [
  "working",
  "waiting",
  "approval",
  "idle",
];

const PEER_LIVENESS_SET: ReadonlySet<string> = new Set(PEER_LIVENESS_STATES);



















export interface PeerLivenessFacts {
  readonly busy: boolean;
  readonly queuedWake: boolean;
}







export function derivePeerLiveness(facts: PeerLivenessFacts): PeerLiveness {
  if (facts.busy) return "working";
  if (facts.queuedWake) return "waiting";
  return "idle";
}












export interface PeerRosterEntry {
  readonly sessionId: string;
  readonly label?: string | null;
  readonly title?: string | null;
  readonly liveness?: string | null;
  readonly activity?: string | null;
  readonly currentTool?: string | null;
  readonly currentTarget?: string | null;
}








export interface PeerRosterSnapshot {
  readonly peers: readonly PeerRosterEntry[];
  readonly selfSessionId?: string | null;
}







export const PEER_ROSTER_MAX_ROWS = TOOL_RESULT_SUMMARY_MAX_ROWS;


function oneLineText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text.length === 0 ? null : text;
}


function peerDisplayName(entry: PeerRosterEntry): string | null {
  return oneLineText(entry.label) ?? oneLineText(entry.title);
}


function normalizePeerLiveness(
  value: string | null | undefined,
): PeerLiveness | "unknown" {
  return typeof value === "string" && PEER_LIVENESS_SET.has(value)
    ? (value as PeerLiveness)
    : "unknown";
}






function peerActivityPhrase(entry: PeerRosterEntry): string | null {
  const activity = oneLineText(entry.activity);
  if (activity !== null) return clampActivity(activity);
  const tool = oneLineText(entry.currentTool);
  if (tool === null) return null;
  const target = oneLineText(entry.currentTarget);
  return clampActivity(
    target === null ? `using ${tool}` : `using ${tool} on ${target}`,
  );
}






export interface PeerRosterCandidate {
  readonly sessionId: string;
  readonly label?: string | null;
  readonly title?: string | null;
  readonly busy?: boolean;
  readonly queuedWake?: boolean;
  readonly activity?: string | null;
  readonly currentTool?: string | null;
  readonly currentTarget?: string | null;
}













export function buildPeerRosterSnapshot(
  selfSessionId: string | null,
  candidates: readonly PeerRosterCandidate[],
): PeerRosterSnapshot {
  const peers: PeerRosterEntry[] = candidates.map((candidate) => ({
    sessionId: candidate.sessionId,
    label: candidate.label ?? null,
    title: candidate.title ?? null,
    liveness: derivePeerLiveness({
      busy: candidate.busy === true,
      queuedWake: candidate.queuedWake === true,
    }),
    activity: candidate.activity ?? null,
    currentTool: candidate.currentTool ?? null,
    currentTarget: candidate.currentTarget ?? null,
  }));
  return { peers, selfSessionId };
}













export function appendPeerRosterTail(
  text: string,
  snapshot?: PeerRosterSnapshot | null,
  language: PolicyLanguage = "en",
): string {
  const roster = renderPeerRoster(snapshot, language);
  return roster === null ? text : `${text}\n\n${roster}`;
}














export function renderPeerRoster(
  snapshot: PeerRosterSnapshot | null | undefined,
  language: PolicyLanguage = "en",
): string | null {
  if (snapshot === null || snapshot === undefined) return null;
  const peers = snapshot.peers;
  if (!Array.isArray(peers)) return null;
  const selfSessionId =
    typeof snapshot.selfSessionId === "string"
      ? snapshot.selfSessionId
      : null;

  const seen = new Set<string>();
  const entries: PeerRosterEntry[] = [];
  for (const peer of peers) {
    if (typeof peer !== "object" || peer === null) continue;
    const sessionId = oneLineText(peer.sessionId);
    if (sessionId === null || sessionId === selfSessionId) continue;
    if (seen.has(sessionId)) continue;
    seen.add(sessionId);
    entries.push({ ...peer, sessionId });
  }
  if (entries.length === 0) return null;

  entries.sort((a, b) =>
    a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0,
  );

  const shown = entries.slice(0, PEER_ROSTER_MAX_ROWS);
  const lines: string[] = [
    language === "zh" ? PEER_ROSTER_SECTION_HEADING_ZH : PEER_ROSTER_SECTION_HEADING,
    "",
    language === "zh" ? PEER_ROSTER_INTRO_ZH : PEER_ROSTER_INTRO,
    "",
    ...shown.map((entry) => {
      const name = peerDisplayName(entry);
      const who =
        name === null || name === entry.sessionId
          ? entry.sessionId
          : `${name} (${entry.sessionId})`;
      const status = normalizePeerLiveness(entry.liveness);
      const activity = peerActivityPhrase(entry);
      return activity === null
        ? `- ${who} — ${status}`
        : `- ${who} — ${status} · ${activity}`;
    }),
  ];
  if (entries.length > PEER_ROSTER_MAX_ROWS) {
    const more = entries.length - PEER_ROSTER_MAX_ROWS;
    lines.push(
      language === "zh"
        ? `- …… 还有 ${more} 个（共 ${entries.length} 个；显示 ${PEER_ROSTER_MAX_ROWS} 个）。`
        : `- … and ${more} more (${entries.length} total; ${PEER_ROSTER_MAX_ROWS} shown).`,
    );
  }
  
  
  
  lines.push("");
  lines.push(
    language === "zh"
      ? PEER_ROSTER_FRESHNESS_LINE_ZH
      : PEER_ROSTER_FRESHNESS_LINE,
  );
  return lines.join("\n");
}


export function noticeFromSettled(
  notice: SettledWorkerNotice,
  transcriptRef: string | null = null,
): WakeNotice {
  return {
    workerId: notice.workerId,
    title: notice.title,
    status: notice.status,
    report: notice.resultText,
    transcriptRef,
  };
}







function appendRePresentedSection(
  sections: string[],
  items: readonly RePresentedNotice[],
  language: PolicyLanguage,
): void {
  if (items.length === 0) return;
  const zh = language === "zh";
  sections.push("");
  sections.push(
    zh ? WAKE_RE_PRESENTED_HEADING_ZH : WAKE_RE_PRESENTED_HEADING,
  );
  sections.push("");
  sections.push(zh ? WAKE_RE_PRESENTED_INTRO_ZH : WAKE_RE_PRESENTED_INTRO);
  for (const item of items) {
    sections.push("");
    sections.push(`### ${item.title} — ${item.status}`);
    sections.push(`${zh ? "待办" : "Todo"}: ${item.todoId}`);
    sections.push(`${zh ? "工作者" : "Worker"}: ${item.workerId}`);
    
    
    sections.push(
      item.transcriptRef !== null
        ? `${zh ? "记录" : "Transcript"}: ${item.transcriptRef}`
        : `${zh ? "记录" : "Transcript"}: ${zh ? "（无）" : "(none)"}`,
    );
    const attempts = item.redriveAttempts;
    if (item.stub === true) {
      
      
      
      const retry = attempts === undefined
        ? ""
        : zh
          ? `（第 ${attempts} 次重试）`
          : ` (redrive attempt ${attempts})`;
      sections.push("");
      sections.push(
        zh
          ? `报告已在更早的唤醒中展示过，此处不再重复${retry}。送达请调用 \`deliver_result(todo_id="${item.todoId}")\`；只有这个调用会把它标记为已送达。`
          : `The report was already shown in an earlier wake and is not repeated here${retry}. Deliver it with \`deliver_result(todo_id="${item.todoId}")\`; only that marks it delivered.`,
      );
      continue;
    }
    sections.push("");
    
    
    
    
    sections.push(
      item.status === "completed"
        ? item.report
        : formatWakeReportBody(item.status, item.report, item.transcriptRef),
    );
  }
}









export function assembleWakeTurn(
  notices: readonly WakeNotice[],
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
  rePresented: readonly RePresentedNotice[] = [],
): string {
  const zh = language === "zh";
  const headings = zh ? WAKE_SECTION_HEADINGS_ZH : WAKE_SECTION_HEADINGS;
  const sections: string[] = [
    headings[0],
    "",
    zh
      ? "你有一个或多个工作者已经结束。详情在下面。"
      : "One or more of your workers has finished. Details are below.",
    "",
    headings[1],
  ];

  if (notices.length === 0) {
    sections.push(zh ? "（无）" : "(none)");
  } else {
    for (const notice of notices) {
      sections.push("");
      sections.push(`### ${notice.title} — ${notice.status}`);
      sections.push(`${zh ? "工作者" : "Worker"}: ${notice.workerId}`);
      sections.push(
        notice.transcriptRef !== null
          ? `${zh ? "记录" : "Transcript"}: ${notice.transcriptRef}`
          : `${zh ? "记录" : "Transcript"}: ${zh ? "（无）" : "(none)"}`,
      );
      sections.push("");
      sections.push(
        formatWakeReportBody(notice.status, notice.report, notice.transcriptRef),
      );
    }
  }

  appendRePresentedSection(sections, rePresented, language);

  sections.push("");
  sections.push(buildWakeInstructionsBlock(language, origin));
  return sections.join("\n");
}










export function assemblePeerWakeTurn(
  notices: readonly PeerNotice[],
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
): string {
  const zh = language === "zh";
  const headings = zh
    ? PEER_WAKE_SECTION_HEADINGS_ZH
    : PEER_WAKE_SECTION_HEADINGS;
  const sections: string[] = [
    `# ${headings[0]}`,
    "",
    zh
      ? "这个回合由同伴收件箱打开。下面的文字不是来自用户。"
      : "This turn was opened by the peer inbox. The text below is not from the user.",
    "",
    headings[1],
  ];

  if (notices.length === 0) {
    sections.push("");
    sections.push(zh ? "（无）" : "(none)");
  } else {
    for (const notice of notices) {
      sections.push("");
      
      
      
      sections.push(
        notice.fromName === notice.fromAgentId
          ? `### ${notice.fromAgentId}`
          : `### ${notice.fromName} (${notice.fromAgentId})`,
      );
      sections.push(
        `- ${zh ? "目标" : "Target"}: ${peerTargetLabel(notice.to)}`,
      );
      
      
      
      sections.push(
        `- ${zh ? "优先级" : "Priority"}: ${notice.priority ? (zh ? "是" : "yes") : zh ? "否" : "no"}`,
      );
      sections.push(`- ${zh ? "收到时间" : "Received"}: ${notice.createdAtMs}`);
      sections.push(
        `- ${zh ? "消息 id" : "Message id"}: ${notice.messageId}`,
      );
      sections.push("");
      sections.push(notice.text);
    }
  }

  sections.push("");
  
  
  
  
  
  
  sections.push(
    notices.length > 0 && notices.every(isWorkerReply)
      ? buildWorkerReplyWakeInstructionsBlock(language, origin)
      : buildPeerWakeInstructionsBlock(language, origin),
  );
  return sections.join("\n");
}
