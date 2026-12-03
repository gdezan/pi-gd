/**
 * Claude Code subscription usage, read the way T3 Code does: ask the installed
 * `claude` CLI for its `/usage` data over the stream-json control protocol
 * (`get_usage`, the request behind the Agent SDK's `usage_EXPERIMENTAL…`).
 * The CLI owns its OAuth login and token refresh, so this adapter never reads
 * or rewrites ~/.claude/.credentials.json.
 *
 * Between probes, pi-claude-bridge re-emits Claude Code's `rate_limit_event`
 * as `anthropic-ratelimit-unified-*` response headers; `parseClaudeHeaders`
 * folds those into the footer mid-turn.
 */

import { spawn } from "node:child_process";
import type { Snapshot, Window } from "./types.ts";
import { clampPercent, finite, snapshot } from "./types.ts";

const CLAUDE_BIN = process.env.CLAUDE_CODE_BIN?.trim() || "claude";
const PROBE_TIMEOUT_MS = 20_000;
const FIVE_HOURS = 5 * 60 * 60;
const SEVEN_DAYS = 7 * 24 * 60 * 60;
const HEADER_PREFIX = "anthropic-ratelimit-unified";

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function isoResetAt(value: unknown): number | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

// ── get_usage response ────────────────────────────────────────────────

function usageWindow(
  value: unknown,
  label: string,
  windowSeconds: number | undefined,
): Window | undefined {
  const entry = record(value);
  const usedPercent = finite(entry?.utilization);
  if (!entry || usedPercent === undefined) return undefined;
  return {
    label,
    usedPercent: clampPercent(usedPercent),
    windowSeconds,
    resetAt: isoResetAt(entry.resets_at),
  };
}

function percentFromAmounts(used: unknown, limit: unknown): number | undefined {
  const u = finite(used);
  const l = finite(limit);
  if (u === undefined || l === undefined || u < 0 || l <= 0) return undefined;
  return clampPercent((u / l) * 100);
}

/** Matches T3 Code: prefer the exact spend budget, fall back to extra-usage credits. */
function extraUsageWindow(rateLimits: Record<string, unknown>): Window | undefined {
  const spend = record(rateLimits.spend);
  const used = record(spend?.used);
  const limit = record(spend?.limit);
  if (
    spend?.enabled === true &&
    typeof used?.currency === "string" &&
    used.currency === limit?.currency &&
    used.exponent === limit?.exponent
  ) {
    const percent = percentFromAmounts(used.amount_minor, limit?.amount_minor);
    if (percent !== undefined) return { label: "Extra", usedPercent: percent };
  }
  const extra = record(rateLimits.extra_usage);
  if (extra?.is_enabled !== true) return undefined;
  const percent =
    percentFromAmounts(extra.used_credits, extra.monthly_limit) ?? finite(extra.utilization);
  return percent === undefined ? undefined : { label: "Extra", usedPercent: clampPercent(percent) };
}

/** get_usage percentages are already 0-100. */
export function parseClaudeUsage(response: unknown): Snapshot {
  const root = record(response);
  if (!root) throw new Error("Claude usage response was not an object");
  const rateLimits = record(root.rate_limits);
  if (root.rate_limits_available !== true || !rateLimits) {
    throw new Error(
      "Claude plan limits are unavailable (API key, Bedrock, or Vertex login); run `claude` and sign in with a subscription",
    );
  }

  const windows: Array<Window | undefined> = [
    usageWindow(rateLimits.five_hour, "5h", FIVE_HOURS),
    usageWindow(rateLimits.seven_day, "7d", SEVEN_DAYS),
    usageWindow(rateLimits.seven_day_opus, "7d Opus", SEVEN_DAYS),
    usageWindow(rateLimits.seven_day_sonnet, "7d Sonnet", SEVEN_DAYS),
  ];
  const modelScoped = Array.isArray(rateLimits.model_scoped) ? rateLimits.model_scoped : [];
  for (const entry of modelScoped) {
    const name = record(entry)?.display_name;
    if (typeof name !== "string" || name.trim() === "") continue;
    const label = `7d ${name.trim()}`;
    if (windows.some((window) => window?.label === label)) continue;
    windows.push(usageWindow(entry, label, SEVEN_DAYS));
  }
  windows.push(extraUsageWindow(rateLimits));

  const result = snapshot(windows);
  if (!result) throw new Error("Claude usage response contained no recognized windows");
  return result;
}

// ── CLI probe ─────────────────────────────────────────────────────────

/** One short-lived `claude` process per probe; it exits when stdin closes. */
function requestClaudeUsage(): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      CLAUDE_BIN,
      [
        "--output-format",
        "stream-json",
        "--verbose",
        "--input-format",
        "stream-json",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--settings",
        JSON.stringify({ disableAllHooks: true }),
      ],
      {
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env,
          ENABLE_CLAUDEAI_MCP_SERVERS: "false",
          CLAUDE_CODE_AUTO_CONNECT_IDE: "0",
          CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: "1",
        },
      },
    );

    let settled = false;
    let stdout = "";
    let stderr = "";
    const finish = (error: Error | undefined, value?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(
      () => finish(new Error(`Claude usage probe timed out after ${PROBE_TIMEOUT_MS / 1000}s`)),
      PROBE_TIMEOUT_MS,
    );

    child.on("error", (error: NodeJS.ErrnoException) =>
      finish(
        error.code === "ENOENT"
          ? new Error("Claude Code CLI (`claude`) is not on PATH; set CLAUDE_CODE_BIN to its path")
          : error,
      ),
    );
    child.on("exit", (code) => {
      const detail = stderr.trim().split("\n").at(-1);
      finish(new Error(`Claude usage probe exited (${code})${detail ? `: ${detail}` : ""}`));
    });
    // An undrained stderr pipe can fill and stall the CLI.
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      let newline: number;
      while ((newline = stdout.indexOf("\n")) >= 0) {
        const line = stdout.slice(0, newline);
        stdout = stdout.slice(newline + 1);
        let message: Record<string, unknown> | undefined;
        try {
          message = record(JSON.parse(line));
        } catch {
          continue;
        }
        const response = record(message?.response);
        if (message?.type !== "control_response" || response?.request_id !== "usage") continue;
        if (response.subtype === "success") finish(undefined, response.response);
        else
          finish(new Error(`Claude usage request failed: ${String(response.error ?? "unknown")}`));
      }
    });

    const send = (requestId: string, request: Record<string, unknown>) =>
      child.stdin.write(
        `${JSON.stringify({ type: "control_request", request_id: requestId, request })}\n`,
      );
    send("init", { subtype: "initialize" });
    send("usage", { subtype: "get_usage", skip_behaviors: true });
  });
}

export async function fetchClaudeUsage(): Promise<Snapshot> {
  return parseClaudeUsage(await requestClaudeUsage());
}

// ── pi-claude-bridge headers ──────────────────────────────────────────

/** Streamed utilization is a 0-1 fraction and resets are epoch seconds, unlike get_usage. */
export function parseClaudeHeaders(headers: Record<string, string>): Snapshot | undefined {
  const lower = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  const number = (name: string) => {
    const raw = lower.get(`${HEADER_PREFIX}-${name}`);
    if (raw === undefined || raw.trim() === "") return undefined;
    const value = Number(raw);
    return Number.isFinite(value) ? value : undefined;
  };
  const window = (abbreviation: string, windowSeconds: number): Window | undefined => {
    const utilization = number(`${abbreviation}-utilization`);
    if (utilization === undefined) return undefined;
    return {
      label: abbreviation,
      usedPercent: clampPercent(utilization * 100),
      windowSeconds,
      resetAt: number(`${abbreviation}-reset`),
    };
  };
  return snapshot([window("5h", FIVE_HOURS), window("7d", SEVEN_DAYS)]);
}
