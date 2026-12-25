/**
 * Antigravity (Google's agentic CLI, `agy`) quota, read the way T3 Code does:
 * run `agy usage --json`. Google's terms prohibit using Antigravity's
 * credentials in outside software, so the CLI alone owns its login and this
 * adapter never touches it.
 */

import { execFile } from "node:child_process";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Snapshot, Window } from "./types.ts";
import { clampPercent, finite, snapshot } from "./types.ts";
import { windowSecondsFor } from "./windows.ts";

const PROBE_TIMEOUT_MS = 30_000;

const runFile = promisify(execFile);

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

// ── Quota parsing ─────────────────────────────────────────────────────

const WINDOW_NAMES: Record<string, string> = { "5h": "5h", weekly: "wk" };

/**
 * `command.data.groups[]` are model families ("Gemini Models", "Claude and GPT
 * models") and each carries `buckets[]` per window. `remaining_fraction` counts
 * down from 1.0, so it inverts into the used-percent the rest of the UI shows.
 */
function parseAntigravityUsage(value: unknown): Snapshot {
  const root = record(value);
  const command = record(root?.command);
  const groups = record(command?.data)?.groups;
  if (root?.status !== "SUCCESS" || command?.name !== "usage" || !Array.isArray(groups)) {
    throw new Error("Antigravity usage output was not a successful quota report");
  }

  const windows: Window[] = [];
  for (const group of groups.map(record)) {
    if (!group || !Array.isArray(group.buckets)) continue;
    for (const entry of group.buckets) {
      const bucket = record(entry);
      const remaining = finite(bucket?.remaining_fraction);
      if (!bucket || remaining === undefined) continue;
      // An untouched bucket has no reset time, or the Unix epoch: its window has not started.
      const resetMs = Date.parse(text(bucket.reset_time));
      const resetAt = resetMs > 0 ? Math.floor(resetMs / 1000) : undefined;
      const name = WINDOW_NAMES[text(bucket.window)] ?? (text(bucket.name) || "quota");
      windows.push({
        label: `${familyName(text(group.name), text(bucket.id))} ${name}`,
        usedPercent: clampPercent((1 - remaining) * 100),
        // Drives the meter's elapsed-time guide; the group prefix is not a window.
        windowSeconds: windowSecondsFor(name),
        resetAt,
      });
    }
  }

  const result = snapshot(windows);
  if (!result) throw new Error("Antigravity usage output contained no recognized windows");
  return result;
}

/** "Gemini Models" -> "Gemini", "Claude and GPT models" -> "Claude+GPT". */
function familyName(group: string, bucketId: string): string {
  if (group) return group.replace(/\s*models?$/i, "").replace(/\s+and\s+/gi, "+");
  if (bucketId.startsWith("gemini-")) return "Gemini";
  return bucketId.startsWith("3p-") ? "Claude+GPT" : "Antigravity";
}

// ── CLI probe ─────────────────────────────────────────────────────────

/** The Windows installer's folder is not on the PATH of a process started before the install. */
function agyCommands(): string[] {
  const localAppData = process.platform === "win32" ? process.env.LOCALAPPDATA : undefined;
  return localAppData ? ["agy", join(localAppData, "agy", "bin", "agy.exe")] : ["agy"];
}

async function runAgyUsage(): Promise<string> {
  for (const command of agyCommands()) {
    // A discarded log keeps each poll from adding a file to agy's log folder
    // and repointing its `cli.log` away from a running conversation.
    const run = runFile(command, ["--log-file", devNull, "usage", "--json"], {
      // Keeps agy from treating the current project as its workspace.
      cwd: tmpdir(),
      env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
      timeout: PROBE_TIMEOUT_MS,
      killSignal: "SIGKILL",
      windowsHide: true,
    });
    run.child.stdin?.end();
    try {
      return (await run).stdout;
    } catch (error) {
      const failure = error as { code?: string | number; killed?: boolean; stderr?: string };
      if (failure.code === "ENOENT") continue;
      if (failure.killed) {
        throw new Error(`Antigravity usage probe timed out after ${PROBE_TIMEOUT_MS / 1000}s`);
      }
      const stderr = failure.stderr?.trim() ?? "";
      if (/please sign in/i.test(stderr)) {
        throw new Error("Antigravity credentials are not configured; run `agy` to sign in");
      }
      if (/unexpected argument "usage"/.test(stderr)) {
        throw new Error("Update Antigravity (`agy`) to 1.5.22 or newer to see limits");
      }
      const detail = stderr.split("\n").at(-1);
      throw new Error(
        `Antigravity usage probe failed (${failure.code})${detail ? `: ${detail}` : ""}`,
      );
    }
  }
  throw new Error("Antigravity is not configured; install the `agy` CLI and sign in");
}

export async function fetchAntigravityUsage(): Promise<Snapshot> {
  return parseAntigravityUsage(JSON.parse(await runAgyUsage()));
}
