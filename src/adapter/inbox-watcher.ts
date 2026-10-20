
















































import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { watch as watchFs, type FSWatcher } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";


export interface InboxQueueEntry {
  readonly jobId: string;
  
  readonly dir: string;
  
  readonly text: string;
  
  readonly images: readonly string[];
}


export interface InboxScanReport {
  
  readonly claimed: readonly InboxQueueEntry[];
  
  readonly skipped: number;
  
  readonly malformed: number;
}

async function readTextIfPresent(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

async function readJsonIfPresent(path: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}


export async function atomicWriteFile(path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, text, "utf8");
  await rename(tmp, path);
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





export async function readInboxQueue(root: string): Promise<{
  entries: InboxQueueEntry[];
  skipped: number;
  malformed: number;
}> {
  const queueText = await readTextIfPresent(join(root, "queue.jsonl"));
  const entries: InboxQueueEntry[] = [];
  let skipped = 0;
  let malformed = 0;
  for (const line of queueText.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      malformed += 1;
      continue;
    }
    if (typeof parsed !== "object" || parsed === null) {
      malformed += 1;
      continue;
    }
    const entry = parsed as Record<string, unknown>;
    const jobId = String(entry.jobId ?? "").trim();
    if (jobId.length === 0) {
      malformed += 1;
      continue;
    }
    
    
    
    const rawDir = String(entry.dir ?? "").trim();
    const dir =
      rawDir.length > 0 && (await pathExists(rawDir))
        ? resolve(rawDir)
        : join(root, jobId);
    const status = await readJsonIfPresent(join(dir, "status.json"));
    if (status !== null && status.status !== "queued") {
      skipped += 1;
      continue;
    }
    const reply = await readTextIfPresent(join(dir, "reply.md"));
    if (reply.trim().length > 0) {
      skipped += 1;
      continue;
    }
    const promptMd = (await readTextIfPresent(join(dir, "prompt.md"))).trim();
    const jobJson = await readJsonIfPresent(join(dir, "job.json"));
    const text =
      promptMd ||
      String(entry.text ?? "").trim() ||
      String(jobJson?.text ?? "").trim();
    if (text.length === 0) {
      
      malformed += 1;
      continue;
    }
    const images = Array.isArray(entry.images)
      ? entry.images.map(String)
      : [];
    entries.push({ jobId, dir, text, images });
  }
  return { entries, skipped, malformed };
}


export async function claimInboxJob(
  entry: InboxQueueEntry,
  nowMs: number,
): Promise<void> {
  await mkdir(entry.dir, { recursive: true });
  await writeStatus(entry.dir, entry.jobId, {
    status: "claimed",
    claimedAt: nowMs,
  });
}


export async function writeInboxReply(
  dir: string,
  jobId: string,
  replyText: string,
  startedAtMs: number | null,
  nowMs: number,
): Promise<void> {
  const text = `${replyText.trim()}\n`;
  await atomicWriteFile(join(dir, "reply.md"), text);
  await writeStatus(dir, jobId, {
    status: "replied",
    startedAt: startedAtMs,
    endedAt: nowMs,
    replyBytes: Buffer.byteLength(text, "utf8"),
  });
}


export async function writeInboxFailed(
  dir: string,
  jobId: string,
  error: string,
  startedAtMs: number | null,
  nowMs: number,
): Promise<void> {
  await writeStatus(dir, jobId, {
    status: "failed",
    startedAt: startedAtMs,
    endedAt: nowMs,
    error: error.slice(0, 2000),
  });
}


export async function writeInboxCancelled(
  dir: string,
  jobId: string,
  reason: string,
  startedAtMs: number | null,
  nowMs: number,
): Promise<void> {
  await writeStatus(dir, jobId, {
    status: "cancelled",
    startedAt: startedAtMs,
    endedAt: nowMs,
    reason: reason.slice(0, 500),
  });
}


export interface InboxJobDiskState {
  
  readonly status: string | null;
  
  readonly replyPresent: boolean;
}






export async function readInboxJobDiskState(
  dir: string,
): Promise<InboxJobDiskState> {
  const status = await readJsonIfPresent(join(dir, "status.json"));
  const statusValue =
    status !== null && typeof status.status === "string"
      ? status.status
      : null;
  const reply = await readTextIfPresent(join(dir, "reply.md"));
  return { status: statusValue, replyPresent: reply.trim().length > 0 };
}








export async function resolveInboxJobText(
  root: string,
  dir: string,
  jobId: string,
): Promise<string | null> {
  const promptMd = (await readTextIfPresent(join(dir, "prompt.md"))).trim();
  if (promptMd.length > 0) return promptMd;
  const queueText = await readTextIfPresent(join(root, "queue.jsonl"));
  for (const line of queueText.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed !== "object" || parsed === null) continue;
      const entry = parsed as Record<string, unknown>;
      if (String(entry.jobId ?? "").trim() !== jobId) continue;
      const text = String(entry.text ?? "").trim();
      if (text.length > 0) return text;
    } catch {
      
    }
  }
  const jobJson = await readJsonIfPresent(join(dir, "job.json"));
  const text = String(jobJson?.text ?? "").trim();
  return text.length > 0 ? text : null;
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








export function startInboxWatcher(
  options: InboxWatcherOptions,
): InboxWatcherHandle {
  const root = options.root;
  const schedule = options.schedule ?? defaultSchedule;
  const now = options.now ?? Date.now;
  const limit = options.limit ?? 50;
  let stopped = false;
  let scanning = false;
  let scanPending = false;
  let cancelWatchDebounce: (() => void) | null = null;
  let cancelRescan: (() => void) | null = null;
  let fsWatcher: FSWatcher | null = null;
  let readySettled = false;
  let settleReady!: () => void;
  const ready = new Promise<void>((resolve) => {
    settleReady = () => {
      if (readySettled) return;
      readySettled = true;
      resolve();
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
      const { entries, skipped, malformed } = await readInboxQueue(root);
      if (malformed > 0) {
        fail(
          new Error(
            `inbox: skipped ${malformed} malformed queue line(s) in ${root}`,
          ),
          "scan",
        );
      }
      const claimed: InboxQueueEntry[] = [];
      for (const entry of entries) {
        if (claimed.length >= limit) break;
        try {
          await claimInboxJob(entry, now());
        } catch (error) {
          fail(error, `claim ${entry.jobId}`);
          continue;
        }
        claimed.push(entry);
        try {
          options.onJob(entry);
        } catch (error) {
          fail(error, `onJob ${entry.jobId}`);
        }
      }
      return { claimed, skipped, malformed };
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
