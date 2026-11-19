











































































import { mkdir, readFile, realpath, rename, lstat, unlink, writeFile } from "node:fs/promises";
import { watch as watchFs, type FSWatcher } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { basename, isAbsolute, join, relative, resolve } from "node:path";


export const INBOX_JOB_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const INBOX_MAX_JOB_ID_LENGTH = 64;

export const INBOX_QUEUE_MAX_BYTES = 4 * 1024 * 1024;

export const INBOX_QUEUE_MAX_LINES = 10_000;

export const INBOX_PROMPT_MAX_BYTES = 1024 * 1024;

export const INBOX_JOB_JSON_MAX_BYTES = 64 * 1024;

export const INBOX_STATUS_JSON_MAX_BYTES = 16 * 1024;

export const INBOX_REPLY_MAX_BYTES = 1024 * 1024;

export const INBOX_MAX_IMAGES = 32;

export const INBOX_IMAGE_PATH_MAX_CHARS = 4096;

export const INBOX_DEFAULT_LIMIT = 50;


export type InboxPromptSource = "prompt.md" | "queue.jsonl" | "job.json" | "unknown";


export interface InboxQueueEntry {
  readonly jobId: string;
  
  readonly dir: string;
  
  readonly text: string;
  
  readonly source: InboxPromptSource;
  
  readonly images: readonly string[];
}


export interface InboxScanReport {
  
  readonly claimed: readonly InboxQueueEntry[];
  
  readonly skipped: number;
  
  readonly malformed: number;
}


export function isValidInboxJobId(value: unknown): boolean {
  return typeof value === "string" && INBOX_JOB_ID_PATTERN.test(value);
}







export function sanitizeInboxJobId(value: unknown): string {
  const raw = typeof value === "string" ? value : "";
  if (isValidInboxJobId(raw)) return raw;
  const cleaned = raw
    .replace(/[^A-Za-z0-9_-]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, INBOX_MAX_JOB_ID_LENGTH);
  return cleaned.length > 0 ? cleaned : "job";
}

function encodedKeyChecksum(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 8);
}













export function inboxCheckpointKey(jobId: string): string {
  if (INBOX_JOB_ID_PATTERN.test(jobId)) return jobId;
  const body = Buffer.from(jobId, "utf8").toString("base64url");
  return `enc_${body}_${encodedKeyChecksum(jobId)}`;
}


export function inboxJobIdFromCheckpointKey(key: string): string {
  if (!key.startsWith("enc_")) return key;
  const at = key.lastIndexOf("_");
  if (at <= 4 || at === key.length - 1) return key;
  const body = key.slice(4, at);
  const tag = key.slice(at + 1);
  try {
    const decoded = Buffer.from(body, "base64url").toString("utf8");
    return encodedKeyChecksum(decoded) === tag ? decoded : key;
  } catch {
    return key;
  }
}


export interface InboxDirResolution {
  readonly dir: string | null;
  readonly reason: string;
}

function unsafeQueueDirReason(raw: string): string | null {
  if (raw.length === 0) return "empty path";
  if (raw.includes("\0")) return "NUL byte";
  if (/^[A-Za-z]:/u.test(raw)) return "drive-absolute path";
  if (raw.startsWith("\\\\") || raw.startsWith("//")) return "UNC or device path";
  if (raw.startsWith("\\") || raw.startsWith("/")) return "absolute path";
  if (raw.includes(":")) return "colon in path";
  const parts = raw.split(/[\\/]+/u);
  if (parts.some((part) => part === "..")) return "'..' traversal component";
  return null;
}

function unsafeRecordedDirReason(raw: string): string | null {
  if (raw.includes("\0")) return "NUL byte";
  if (/^\\\\[.?]\\/u.test(raw) || raw.startsWith("\\\\.\\")) return "device path";
  if (raw.startsWith("\\\\") || raw.startsWith("//")) return "UNC path";
  const parts = raw.split(/[\\/]+/u);
  if (parts.some((part) => part === "..")) return "'..' traversal component";
  return null;
}

function sameName(left: string, right: string): boolean {
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

async function realpathOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}


async function inspectDirectory(
  path: string,
): Promise<{ readonly ok: true; readonly real: string } | { readonly ok: false; readonly reason: string }> {
  let info;
  try {
    info = await lstat(path);
  } catch {
    return { ok: false, reason: "does not exist" };
  }
  if (info.isSymbolicLink()) return { ok: false, reason: "symlink/junction target" };
  if (!info.isDirectory()) return { ok: false, reason: "not a directory" };
  const real = await realpathOrNull(path);
  if (real === null) return { ok: false, reason: "realpath failed" };
  return { ok: true, real };
}


function isJobDirUnderRoot(rootReal: string, targetReal: string, jobId: string): boolean {
  const rel = relative(rootReal, targetReal);
  if (rel.length === 0 || isAbsolute(rel)) return false;
  const segments = rel.split(/[\\/]+/u).filter((segment) => segment.length > 0);
  return segments.length === 1 && sameName(segments[0] as string, jobId);
}

async function resolveFallbackJobDir(rootReal: string, jobId: string): Promise<InboxDirResolution> {
  const target = join(rootReal, jobId);
  const inspected = await inspectDirectory(target);
  if (inspected.ok) {
    if (!isJobDirUnderRoot(rootReal, inspected.real, jobId)) {
      return { dir: null, reason: "job dir resolves outside the inbox root" };
    }
    return { dir: inspected.real, reason: "" };
  }
  if (inspected.reason === "does not exist") {
    
    
    return { dir: target, reason: "" };
  }
  return { dir: null, reason: inspected.reason };
}







export async function resolveQueueJobDir(
  root: string,
  jobId: string,
  rawDir: string,
): Promise<InboxDirResolution> {
  if (!isValidInboxJobId(jobId)) {
    return { dir: null, reason: "unsafe job id" };
  }
  if (root.trim().length === 0) return { dir: null, reason: "empty inbox root" };
  if (!isAbsolute(root)) return { dir: null, reason: "inbox root is not absolute" };
  const rootReal = await realpathOrNull(root);
  if (rootReal === null) return { dir: null, reason: "inbox root is not resolvable" };

  const hint = rawDir.trim();
  if (hint.length > 0) {
    const unsafe = unsafeQueueDirReason(hint);
    if (unsafe !== null) return { dir: null, reason: `unsafe dir hint (${unsafe})` };
    const candidate = resolve(rootReal, hint);
    const inspected = await inspectDirectory(candidate);
    if (inspected.ok) {
      if (!isJobDirUnderRoot(rootReal, inspected.real, jobId)) {
        return {
          dir: null,
          reason: "dir hint is not this job's directory under the inbox root",
        };
      }
      return { dir: inspected.real, reason: "" };
    }
    if (inspected.reason !== "does not exist") {
      return { dir: null, reason: inspected.reason };
    }
    
    
  }
  return resolveFallbackJobDir(rootReal, jobId);
}








export async function resolveRecordedJobDir(
  root: string,
  jobId: string,
  recordedDir: string,
): Promise<InboxDirResolution> {
  if (!isValidInboxJobId(jobId)) {
    return { dir: null, reason: "unsafe job id" };
  }
  const raw = recordedDir.trim();
  if (raw.length === 0) {
    if (root.trim().length === 0) {
      return { dir: null, reason: "no recorded dir and no inbox root" };
    }
    if (!isAbsolute(root)) return { dir: null, reason: "inbox root is not absolute" };
    const rootReal = await realpathOrNull(root);
    if (rootReal === null) return { dir: null, reason: "inbox root is not resolvable" };
    return resolveFallbackJobDir(rootReal, jobId);
  }
  const unsafe = unsafeRecordedDirReason(raw);
  if (unsafe !== null) return { dir: null, reason: `unsafe recorded dir (${unsafe})` };
  if (!isAbsolute(raw)) return { dir: null, reason: "recorded dir is not absolute" };

  const inspected = await inspectDirectory(raw);
  if (!inspected.ok) {
    if (inspected.reason === "does not exist") {
      if (root.trim().length === 0) {
        
        
        
        if (!sameName(basename(raw), jobId)) {
          return { dir: null, reason: "recorded dir is not named after the job id" };
        }
        return { dir: raw, reason: "" };
      }
      
      
      
      if (!isAbsolute(root)) return { dir: null, reason: "inbox root is not absolute" };
      const rootReal = await realpathOrNull(root);
      if (rootReal === null) return { dir: null, reason: "inbox root is not resolvable" };
      return resolveFallbackJobDir(rootReal, jobId);
    }
    return { dir: null, reason: inspected.reason };
  }

  if (root.trim().length === 0) {
    if (!sameName(basename(inspected.real), jobId)) {
      return { dir: null, reason: "recorded dir is not named after the job id" };
    }
    return { dir: inspected.real, reason: "" };
  }

  if (!isAbsolute(root)) return { dir: null, reason: "inbox root is not absolute" };
  const rootReal = await realpathOrNull(root);
  if (rootReal === null) return { dir: null, reason: "inbox root is not resolvable" };
  if (!isJobDirUnderRoot(rootReal, inspected.real, jobId)) {
    return {
      dir: null,
      reason: "recorded dir is not this job's directory under the inbox root",
    };
  }
  return { dir: inspected.real, reason: "" };
}

type CappedRead =
  | { readonly kind: "missing" }
  | { readonly kind: "unsafe"; readonly reason: string }
  | { readonly kind: "oversized"; readonly bytes: number }
  | { readonly kind: "ok"; readonly text: string };


async function readFileCapped(path: string, maxBytes: number): Promise<CappedRead> {
  let info;
  try {
    info = await lstat(path);
  } catch {
    return { kind: "missing" };
  }
  if (info.isSymbolicLink()) return { kind: "unsafe", reason: "symlink" };
  if (!info.isFile()) return { kind: "unsafe", reason: "not a regular file" };
  if (info.size > maxBytes) return { kind: "oversized", bytes: info.size };
  try {
    return { kind: "ok", text: await readFile(path, "utf8") };
  } catch {
    return { kind: "missing" };
  }
}

type CappedJsonRead =
  | { readonly kind: "missing" }
  | { readonly kind: "unsafe"; readonly reason: string }
  | { readonly kind: "oversized"; readonly bytes: number }
  | { readonly kind: "invalid" }
  | { readonly kind: "ok"; readonly value: Record<string, unknown> };

async function readJsonCapped(path: string, maxBytes: number): Promise<CappedJsonRead> {
  const read = await readFileCapped(path, maxBytes);
  if (read.kind !== "ok") return read;
  let parsed: unknown;
  try {
    parsed = JSON.parse(read.text);
  } catch {
    return { kind: "invalid" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { kind: "invalid" };
  }
  return { kind: "ok", value: parsed as Record<string, unknown> };
}





async function readQueueFile(
  root: string,
): Promise<{ readonly text: string; readonly problem: string | null }> {
  if (root.trim().length === 0) return { text: "", problem: "empty inbox root" };
  if (!isAbsolute(root)) return { text: "", problem: "inbox root is not absolute" };
  const read = await readFileCapped(join(root, "queue.jsonl"), INBOX_QUEUE_MAX_BYTES);
  if (read.kind === "missing") return { text: "", problem: null };
  if (read.kind === "unsafe") return { text: "", problem: `queue.jsonl: ${read.reason}` };
  if (read.kind === "oversized") {
    return {
      text: "",
      problem: `queue.jsonl is ${read.bytes} bytes (cap ${INBOX_QUEUE_MAX_BYTES}); skipping`,
    };
  }
  const lines = read.text.split("\n");
  if (lines.length > INBOX_QUEUE_MAX_LINES) {
    return {
      text: "",
      problem: `queue.jsonl has ${lines.length} lines (cap ${INBOX_QUEUE_MAX_LINES}); skipping`,
    };
  }
  return { text: read.text, problem: null };
}

export interface ReadInboxQueueOptions {
  
  readonly limit?: number;
  
  readonly onProblem?: (reason: string) => void;
}






export async function readInboxQueue(
  root: string,
  options: ReadInboxQueueOptions = {},
): Promise<{
  entries: InboxQueueEntry[];
  skipped: number;
  malformed: number;
  problems: readonly string[];
}> {
  const problems: string[] = [];
  const problem = (reason: string): void => {
    problems.push(reason);
    try {
      options.onProblem?.(reason);
    } catch {
      
    }
  };
  const requestedLimit = options.limit;
  const limit =
    typeof requestedLimit === "number" &&
    Number.isFinite(requestedLimit) &&
    requestedLimit >= 1
      ? Math.floor(requestedLimit)
      : INBOX_DEFAULT_LIMIT;

  const queue = await readQueueFile(root);
  if (queue.problem !== null) {
    problem(queue.problem);
    return { entries: [], skipped: 0, malformed: 1, problems };
  }

  const entries: InboxQueueEntry[] = [];
  let skipped = 0;
  let malformed = 0;
  let lineNumber = 0;
  for (const line of queue.text.split("\n")) {
    lineNumber += 1;
    if (entries.length >= limit) break;
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      malformed += 1;
      problem(`queue line ${lineNumber}: unparsable JSON`);
      continue;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      malformed += 1;
      problem(`queue line ${lineNumber}: not a JSON object`);
      continue;
    }
    const entry = parsed as Record<string, unknown>;

    const rawJobId = entry["jobId"];
    if (typeof rawJobId !== "string" || !isValidInboxJobId(rawJobId)) {
      malformed += 1;
      problem(`queue line ${lineNumber}: unsafe or missing jobId`);
      continue;
    }
    const jobId = rawJobId;

    const rawDirValue = entry["dir"];
    if (
      rawDirValue !== undefined &&
      rawDirValue !== null &&
      typeof rawDirValue !== "string"
    ) {
      malformed += 1;
      problem(`queue line ${lineNumber} (${jobId}): dir is not a string`);
      continue;
    }
    const rawDir = typeof rawDirValue === "string" ? rawDirValue : "";
    const resolvedDir = await resolveQueueJobDir(root, jobId, rawDir);
    if (resolvedDir.dir === null) {
      malformed += 1;
      problem(`queue line ${lineNumber} (${jobId}): ${resolvedDir.reason}`);
      continue;
    }
    const dir = resolvedDir.dir;

    const statusRead = await readJsonCapped(
      join(dir, "status.json"),
      INBOX_STATUS_JSON_MAX_BYTES,
    );
    if (statusRead.kind === "oversized") {
      malformed += 1;
      problem(`job ${jobId}: status.json is oversized; skipping`);
      continue;
    }
    if (statusRead.kind === "unsafe") {
      malformed += 1;
      problem(`job ${jobId}: status.json ${statusRead.reason}; skipping`);
      continue;
    }
    const status = statusRead.kind === "ok" ? statusRead.value : null;
    if (status !== null && status["status"] !== "queued") {
      skipped += 1;
      continue;
    }

    try {
      await lstat(join(dir, "claim.lock"));
      skipped += 1;
      continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        skipped += 1;
        continue;
      }
    }

    const replyRead = await readFileCapped(join(dir, "reply.md"), INBOX_REPLY_MAX_BYTES);
    if (replyRead.kind === "oversized") {
      skipped += 1;
      problem(`job ${jobId}: reply.md is oversized; treating the job as done`);
      continue;
    }
    if (replyRead.kind === "unsafe") {
      skipped += 1;
      problem(`job ${jobId}: reply.md ${replyRead.reason}; treating the job as done`);
      continue;
    }
    if (replyRead.kind === "ok" && replyRead.text.trim().length > 0) {
      skipped += 1;
      continue;
    }

    const promptRead = await readFileCapped(
      join(dir, "prompt.md"),
      INBOX_PROMPT_MAX_BYTES,
    );
    if (promptRead.kind === "oversized") {
      malformed += 1;
      problem(`job ${jobId}: prompt.md is oversized; skipping`);
      continue;
    }
    if (promptRead.kind === "unsafe") {
      malformed += 1;
      problem(`job ${jobId}: prompt.md ${promptRead.reason}; skipping`);
      continue;
    }
    const promptMd = promptRead.kind === "ok" ? promptRead.text.trim() : "";

    const jobRead = await readJsonCapped(
      join(dir, "job.json"),
      INBOX_JOB_JSON_MAX_BYTES,
    );
    if (jobRead.kind === "oversized") {
      malformed += 1;
      problem(`job ${jobId}: job.json is oversized; skipping`);
      continue;
    }
    if (jobRead.kind === "unsafe") {
      malformed += 1;
      problem(`job ${jobId}: job.json ${jobRead.reason}; skipping`);
      continue;
    }
    const jobJson = jobRead.kind === "ok" ? jobRead.value : null;

    
    
    const rawText = entry["text"];
    if (rawText !== undefined && typeof rawText !== "string") {
      malformed += 1;
      problem(`job ${jobId}: entry.text is not a string; skipping`);
      continue;
    }
    const entryText = typeof rawText === "string" ? rawText.trim() : "";

    const jobTextValue = jobJson?.["text"];
    if (jobTextValue !== undefined && typeof jobTextValue !== "string") {
      malformed += 1;
      problem(`job ${jobId}: job.json.text is not a string; skipping`);
      continue;
    }
    const jobText = typeof jobTextValue === "string" ? jobTextValue.trim() : "";

    let text = "";
    let source: InboxPromptSource = "unknown";
    if (promptMd.length > 0) {
      text = promptMd;
      source = "prompt.md";
    } else if (entryText.length > 0) {
      text = entryText;
      source = "queue.jsonl";
    } else if (jobText.length > 0) {
      text = jobText;
      source = "job.json";
    }
    if (text.length === 0) {
      
      malformed += 1;
      problem(`job ${jobId}: no resolvable prompt text`);
      continue;
    }

    const rawImages = entry["images"];
    const images = Array.isArray(rawImages)
      ? rawImages
          .filter((value): value is string => typeof value === "string")
          .slice(0, INBOX_MAX_IMAGES)
          .map((value) => value.slice(0, INBOX_IMAGE_PATH_MAX_CHARS))
      : [];

    entries.push({ jobId, dir, text, source, images });
  }
  return { entries, skipped, malformed, problems };
}





async function writeStatus(
  dir: string,
  jobId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await atomicWriteFile(
    join(dir, "status.json"),
    `${JSON.stringify({ jobId, ...payload }, null, 2)}\n`,
  );
}


export async function atomicWriteFile(path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, text, "utf8");
  await rename(tmp, path);
}

const TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  "replied",
  "failed",
  "cancelled",
]);

function isTerminalStatus(value: unknown): boolean {
  return typeof value === "string" && TERMINAL_STATUSES.has(value);
}










export async function claimInboxJob(
  entry: InboxQueueEntry,
  nowMs: number,
  root = "",
): Promise<boolean> {
  if (!isValidInboxJobId(entry.jobId)) return false;
  const resolved = await resolveRecordedJobDir(root, entry.jobId, entry.dir);
  if (resolved.dir === null) return false;
  const dir = resolved.dir;

  await mkdir(dir, { recursive: true });

  
  
  
  const lockPath = join(dir, "claim.lock");
  try {
    await writeFile(
      lockPath,
      `${JSON.stringify({ jobId: entry.jobId, atMs: nowMs })}\n`,
      { encoding: "utf8", flag: "wx" },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }

  let claimed = false;
  try {
    const status = await readJsonCapped(
      join(dir, "status.json"),
      INBOX_STATUS_JSON_MAX_BYTES,
    );
    if (status.kind === "oversized" || status.kind === "unsafe") return false;
    if (status.kind === "ok" && status.value["status"] !== "queued") {
      return false;
    }
    const reply = await readFileCapped(join(dir, "reply.md"), INBOX_REPLY_MAX_BYTES);
    if (reply.kind === "oversized" || reply.kind === "unsafe") return false;
    if (reply.kind === "ok" && reply.text.trim().length > 0) return false;
    await writeStatus(dir, entry.jobId, { status: "claimed", claimedAt: nowMs });
    claimed = true;
    return true;
  } finally {
    if (!claimed) {
      
      
      try {
        await unlink(lockPath);
      } catch {
        
      }
    }
  }
}







export async function writeInboxReply(
  dir: string,
  jobId: string,
  replyText: string,
  startedAtMs: number | null,
  nowMs: number,
): Promise<boolean> {
  if (!isValidInboxJobId(jobId)) return false;
  if (replyText.trim().length === 0) return false;
  const existingReply = await readFileCapped(join(dir, "reply.md"), INBOX_REPLY_MAX_BYTES);
  if (
    existingReply.kind === "oversized" ||
    existingReply.kind === "unsafe" ||
    (existingReply.kind === "ok" && existingReply.text.trim().length > 0)
  ) {
    return false;
  }
  const status = await readJsonCapped(
    join(dir, "status.json"),
    INBOX_STATUS_JSON_MAX_BYTES,
  );
  if (
    status.kind === "oversized" ||
    status.kind === "unsafe" ||
    (status.kind === "ok" && isTerminalStatus(status.value["status"]))
  ) {
    return false;
  }
  const text = `${replyText.trim()}\n`;
  await atomicWriteFile(join(dir, "reply.md"), text);
  await writeStatus(dir, jobId, {
    status: "replied",
    startedAt: startedAtMs,
    endedAt: nowMs,
    replyBytes: Buffer.byteLength(text, "utf8"),
  });
  return true;
}


export async function writeInboxFailed(
  dir: string,
  jobId: string,
  error: string,
  startedAtMs: number | null,
  nowMs: number,
): Promise<boolean> {
  return writeTerminalStatus(dir, jobId, "failed", {
    error: error.slice(0, 2000),
  }, startedAtMs, nowMs);
}


export async function writeInboxCancelled(
  dir: string,
  jobId: string,
  reason: string,
  startedAtMs: number | null,
  nowMs: number,
): Promise<boolean> {
  return writeTerminalStatus(dir, jobId, "cancelled", {
    reason: reason.slice(0, 500),
  }, startedAtMs, nowMs);
}





async function writeTerminalStatus(
  dir: string,
  jobId: string,
  status: "failed" | "cancelled",
  payload: Record<string, unknown>,
  startedAtMs: number | null,
  nowMs: number,
): Promise<boolean> {
  if (!isValidInboxJobId(jobId)) return false;
  const existingStatus = await readJsonCapped(
    join(dir, "status.json"),
    INBOX_STATUS_JSON_MAX_BYTES,
  );
  if (
    existingStatus.kind === "oversized" ||
    existingStatus.kind === "unsafe" ||
    (existingStatus.kind === "ok" && isTerminalStatus(existingStatus.value["status"]))
  ) {
    return false;
  }
  const reply = await readFileCapped(join(dir, "reply.md"), INBOX_REPLY_MAX_BYTES);
  if (
    reply.kind === "oversized" ||
    reply.kind === "unsafe" ||
    (reply.kind === "ok" && reply.text.trim().length > 0)
  ) {
    return false;
  }
  await writeStatus(dir, jobId, {
    status,
    startedAt: startedAtMs,
    endedAt: nowMs,
    ...payload,
  });
  return true;
}


export interface InboxJobDiskState {
  
  readonly status: string | null;
  




  readonly replyPresent: boolean;
}






export async function readInboxJobDiskState(
  dir: string,
): Promise<InboxJobDiskState> {
  const status = await readJsonCapped(
    join(dir, "status.json"),
    INBOX_STATUS_JSON_MAX_BYTES,
  );
  const statusValue =
    status.kind === "ok" && typeof status.value["status"] === "string"
      ? status.value["status"]
      : null;
  const reply = await readFileCapped(join(dir, "reply.md"), INBOX_REPLY_MAX_BYTES);
  return {
    status: statusValue,
    replyPresent:
      reply.kind === "oversized" ||
      reply.kind === "unsafe" ||
      (reply.kind === "ok" && reply.text.trim().length > 0),
  };
}


export interface ResolvedInboxJobText {
  readonly text: string;
  readonly source: InboxPromptSource;
}










export async function resolveInboxJobText(
  root: string,
  dir: string,
  jobId: string,
): Promise<ResolvedInboxJobText | null> {
  if (!isValidInboxJobId(jobId)) return null;

  const promptRead = await readFileCapped(
    join(dir, "prompt.md"),
    INBOX_PROMPT_MAX_BYTES,
  );
  if (promptRead.kind === "oversized" || promptRead.kind === "unsafe") return null;
  const promptMd = promptRead.kind === "ok" ? promptRead.text.trim() : "";
  if (promptMd.length > 0) return { text: promptMd, source: "prompt.md" };

  if (root.trim().length > 0) {
    const queue = await readQueueFile(root);
    if (queue.text.length > 0) {
      for (const line of queue.text.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.length === 0) continue;
        try {
          const parsed: unknown = JSON.parse(trimmed);
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            continue;
          }
          const entry = parsed as Record<string, unknown>;
          if (entry["jobId"] !== jobId) continue;
          const text = entry["text"];
          if (typeof text === "string" && text.trim().length > 0) {
            return { text: text.trim(), source: "queue.jsonl" };
          }
        } catch {
          
        }
      }
    }
  }

  const jobRead = await readJsonCapped(
    join(dir, "job.json"),
    INBOX_JOB_JSON_MAX_BYTES,
  );
  if (jobRead.kind === "oversized" || jobRead.kind === "unsafe") return null;
  if (jobRead.kind === "ok") {
    const value = jobRead.value["text"];
    if (typeof value === "string" && value.trim().length > 0) {
      return { text: value.trim(), source: "job.json" };
    }
  }
  return null;
}

export interface InboxWatcherOptions {
  
  readonly root: string;
  
  readonly rescanIntervalMs: number;
  
  readonly onJob: (entry: InboxQueueEntry) => void;
  
  readonly onError: (error: unknown, context: string) => void;
  




  readonly schedule?: (fn: () => void, ms: number) => () => void;
  
  readonly now?: () => number;
  
  readonly limit?: number;
}

export interface InboxWatcherHandle {
  
  stop(): void;
  







  readonly ready: Promise<void>;
  




  scanOnce(): Promise<InboxScanReport | null>;
}


const WATCH_DEBOUNCE_MS = 25;

function defaultSchedule(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms);
  
  timer.unref?.();
  return () => clearTimeout(timer);
}


function inertHandle(onError: (error: unknown, context: string) => void): InboxWatcherHandle {
  try {
    onError(
      new Error(
        "inbox watcher refused to start: the root must be a non-empty absolute path",
      ),
      "start",
    );
  } catch {
    
  }
  return {
    ready: Promise.resolve(),
    stop(): void {},
    scanOnce: async (): Promise<InboxScanReport | null> => null,
  };
}











export function startInboxWatcher(
  options: InboxWatcherOptions,
): InboxWatcherHandle {
  const root = options.root.trim();
  if (root.length === 0 || !isAbsolute(root)) {
    return inertHandle(options.onError);
  }
  const schedule = options.schedule ?? defaultSchedule;
  const now = options.now ?? Date.now;
  const limit = options.limit ?? INBOX_DEFAULT_LIMIT;
  let stopped = false;
  let scanning = false;
  let scanPending = false;
  let cancelWatchDebounce: (() => void) | null = null;
  let cancelRescan: (() => void) | null = null;
  let fsWatcher: FSWatcher | null = null;
  let readySettled = false;
  let settleReady!: () => void;
  const ready = new Promise<void>((resolveReady) => {
    settleReady = () => {
      if (readySettled) return;
      readySettled = true;
      resolveReady();
    };
  });

  const fail = (error: unknown, context: string): void => {
    try {
      options.onError(error, context);
    } catch {
      
    }
  };

  async function scanOnce(): Promise<InboxScanReport | null> {
    if (stopped || scanning) return null;
    scanning = true;
    try {
      const { entries, skipped, malformed } = await readInboxQueue(root, {
        limit,
        onProblem: (reason) => fail(new Error(`inbox: ${reason}`), "scan skip"),
      });
      if (malformed > 0) {
        fail(
          new Error(
            `inbox: skipped ${malformed} malformed queue line(s) in ${root}`,
          ),
          "scan",
        );
      }
      const claimed: InboxQueueEntry[] = [];
      let skippedCount = skipped;
      for (const entry of entries) {
        if (claimed.length >= limit) break;
        let won: boolean;
        try {
          won = await claimInboxJob(entry, now(), root);
        } catch (error) {
          fail(error, `claim ${entry.jobId}`);
          continue;
        }
        if (!won) {
          skippedCount += 1;
          continue;
        }
        claimed.push(entry);
        try {
          options.onJob(entry);
        } catch (error) {
          fail(error, `onJob ${entry.jobId}`);
        }
      }
      return { claimed, skipped: skippedCount, malformed };
    } catch (error) {
      fail(error, "scan");
      return null;
    } finally {
      scanning = false;
    }
  }

  
  function scheduleScan(): void {
    if (stopped || scanPending) return;
    scanPending = true;
    cancelWatchDebounce = schedule(() => {
      scanPending = false;
      cancelWatchDebounce = null;
      void scanOnce();
    }, WATCH_DEBOUNCE_MS);
  }

  function armRescan(): void {
    if (stopped) return;
    cancelRescan = schedule(() => {
      cancelRescan = null;
      void scanOnce().then(() => {
        armRescan();
      });
    }, Math.max(1000, options.rescanIntervalMs));
  }

  
  function closeFsWatcher(): void {
    if (fsWatcher === null) return;
    const watcher = fsWatcher;
    fsWatcher = null;
    try {
      watcher.close();
    } catch {
      
    }
  }

  void (async () => {
    try {
      await mkdir(root, { recursive: true });
    } catch (error) {
      fail(error, "ensure dir");
    }
    if (stopped) {
      settleReady();
      return;
    }
    try {
      fsWatcher = watchFs(root, { persistent: false }, () => scheduleScan());
      fsWatcher.on("error", (error: Error) => {
        fail(error, "fs.watch");
        
        
        
        closeFsWatcher();
      });
    } catch (error) {
      fail(error, "start fs.watch");
    }
    
    
    
    await scanOnce();
    if (stopped) {
      settleReady();
      return;
    }
    armRescan();
    settleReady();
  })();

  return {
    ready,
    stop(): void {
      if (stopped) return;
      stopped = true;
      cancelWatchDebounce?.();
      cancelWatchDebounce = null;
      cancelRescan?.();
      cancelRescan = null;
      
      
      closeFsWatcher();
      settleReady();
    },
    scanOnce,
  };
}
