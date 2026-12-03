import { stripVTControlCharacters } from "node:util";
import type { AssistantMessage, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
  Theme,
  ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import { Box, Container, truncateToWidth, type Component } from "@earendil-works/pi-tui";

const explorationTools = new Set(["read", "grep", "find", "ffgrep", "fffind"]);
type ToolOutput = Pick<ToolResultMessage, "content" | "isError">;

type Exploration = {
  call: ToolCall;
  run: Exploration[];
  index: number;
  status: "pending" | "running" | "done";
  image: boolean;
  error?: string;
};

type NativeContext = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];
type NativeRow = {
  state: Record<string, unknown>;
  call?: Component;
  result?: Component;
  box?: Box;
};

function clean(text: string): string {
  return stripVTControlCharacters(text)
    .replace(/\p{Cc}/gu, " ")
    .trim();
}

function target(call: ToolCall): string {
  const args = call.arguments;
  const path = typeof args.path === "string" ? clean(args.path) : "";
  if (call.name === "read") {
    const file = typeof args.file_path === "string" ? clean(args.file_path) : path;
    return file || "(no path)";
  }
  const pattern = typeof args.pattern === "string" ? clean(args.pattern) : "";
  return [pattern, path && `in ${path}`].filter(Boolean).join(" ") || "(no pattern)";
}

function describe(call: ToolCall): string {
  return `${call.name} ${target(call)}`;
}

function setOutcome(member: Exploration, result: ToolOutput): void {
  member.status = "done";
  member.image = result.content.some((block) => block.type === "image");
  member.error = result.isError
    ? result.content
        .flatMap((block) => (block.type === "text" ? block.text.split("\n") : []))
        .map(clean)
        .find(Boolean) || "Unknown error"
    : undefined;
}

function summary(group: Exploration[], theme: Theme): string {
  const running = group.filter((member) => member.status === "running");
  const pending = group.filter((member) => member.status === "pending").length;
  const failed = group.filter((member) => member.error !== undefined);
  const parts: string[] = [];
  const firstFailure = failed[0];
  if (group.length === 1 && !firstFailure) parts.push(theme.fg("muted", describe(group[0]!.call)));
  if (group.length > 1) {
    const reads = group.filter((member) => member.call.name === "read").length;
    const searches = group.length - reads;
    if (reads) parts.push(theme.fg("muted", `${reads} read${reads === 1 ? "" : "s"}`));
    if (searches) parts.push(theme.fg("muted", `${searches} search${searches === 1 ? "" : "es"}`));
  }
  if (running.length) {
    const target = group.length > 1 && !firstFailure ? `: ${describe(running[0]!.call)}` : "";
    parts.push(theme.fg("warning", `${running.length} running${target}`));
  }
  if (pending) parts.push(theme.fg("warning", `${pending} pending`));
  if (firstFailure)
    parts.push(
      theme.fg(
        "error",
        `${failed.length} failed: ${describe(firstFailure.call)} — ${firstFailure.error}`,
      ),
    );
  return parts.join(theme.fg("dim", " · "));
}

export function registerTranscript(pi: ExtensionAPI): void {
  const members = new Map<string, Exploration>();
  const unavailable = new Set<string>();

  function addMessage(message: AssistantMessage, results?: Map<string, ToolOutput>): void {
    if (message.stopReason === "aborted" || message.stopReason === "error") return;
    let run: Exploration[] = [];
    for (const block of message.content) {
      if (block.type !== "toolCall") {
        if (block.type !== "text" || block.text.trim()) run = [];
        continue;
      }
      const result = results?.get(block.id);
      if (!explorationTools.has(block.name) || (results && !result)) {
        run = [];
        continue;
      }
      const member: Exploration = {
        call: block,
        run,
        index: run.length,
        status: "pending",
        image: false,
      };
      if (result) setOutcome(member, result);
      if (member.image) {
        run = [];
        continue;
      }
      run.push(member);
      members.set(block.id, member);
    }
  }

  function rebuild(ctx: ExtensionContext): void {
    members.clear();
    if (ctx.mode !== "tui") return;
    const entries = ctx.sessionManager.buildContextEntries();
    const results = new Map<string, ToolOutput>();
    for (const entry of entries) {
      if (entry.type === "message" && entry.message.role === "toolResult") {
        results.set(entry.message.toolCallId, entry.message);
      }
    }
    for (const entry of entries) {
      if (entry.type === "message" && entry.message.role === "assistant") {
        addMessage(entry.message, results);
      }
    }
  }

  function eligible(member: Exploration): boolean {
    return !member.image && !unavailable.has(member.call.name);
  }

  function groupLedBy(member: Exploration): Exploration[] | undefined {
    const { run, index } = member;
    if (!eligible(member) || (index > 0 && eligible(run[index - 1]!))) return undefined;
    let end = index + 1;
    while (end < run.length && eligible(run[end]!)) end++;
    return run.slice(index, end);
  }

  pi.on("session_start", (_event, ctx) => rebuild(ctx));
  pi.on("session_tree", (_event, ctx) => rebuild(ctx));
  pi.on("session_shutdown", () => members.clear());
  pi.on("message_end", (event, ctx) => {
    if (ctx.mode === "tui" && event.message.role === "assistant") addMessage(event.message);
  });
  pi.on("tool_execution_start", (event) => {
    if (event.parentToolCallId) return;
    const member = members.get(event.toolCallId);
    if (member) member.status = "running";
  });
  pi.on("tool_execution_update", (event) => {
    if (event.parentToolCallId) return;
    const member = members.get(event.toolCallId);
    if (member)
      member.image = event.partialResult.content.some(
        (block: ToolOutput["content"][number]) => block.type === "image",
      );
  });
  pi.on("tool_execution_end", (event) => {
    if (event.parentToolCallId) return;
    const member = members.get(event.toolCallId);
    if (member) setOutcome(member, { content: event.result.content, isError: event.isError });
  });

  pi.registerToolRenderer((name, next) => {
    const base = next();
    if (!explorationTools.has(name)) return base;
    if (!base?.renderCall || !base.renderResult) {
      unavailable.add(name);
      return base;
    }
    const { renderCall, renderResult } = base;
    const nativeRows = new WeakMap<object, NativeRow>();
    const nativeRow = (ctx: NativeContext): NativeRow => {
      let row = nativeRows.get(ctx.state);
      if (!row) {
        row = { state: {} };
        nativeRows.set(ctx.state, row);
      }
      return row;
    };
    const folded = (ctx: NativeContext): Exploration | undefined => {
      if (ctx.expanded) return undefined;
      const member = members.get(ctx.toolCallId);
      return member && eligible(member) ? member : undefined;
    };

    return {
      renderShell: "self",
      renderCall(args, theme, ctx) {
        const member = folded(ctx);
        if (member) {
          // Sibling results can arrive in any order. Read the current run at render time so a
          // completed row can still update its summary or become the leader after an image read.
          return {
            render(width) {
              const group = groupLedBy(member);
              return group ? [truncateToWidth(summary(group, theme), width)] : [];
            },
            invalidate() {},
          };
        }
        const row = nativeRow(ctx);
        row.call = renderCall(args, theme, { ...ctx, state: row.state, lastComponent: row.call });
        if (base.renderShell === "self") return row.call;
        const bg = ctx.isPartial ? "toolPendingBg" : ctx.isError ? "toolErrorBg" : "toolSuccessBg";
        row.box = new Box(ctx.outputPad, 1, (line) => theme.bg(bg, line));
        row.box.addChild(row.call);
        return row.box;
      },
      renderResult(result, options, theme, ctx) {
        if (folded(ctx)) return new Container();
        const row = nativeRow(ctx);
        row.result = renderResult(result, options, theme, {
          ...ctx,
          state: row.state,
          lastComponent: row.result,
        });
        if (base.renderShell === "self") return row.result;
        row.box?.addChild(row.result);
        return new Container();
      },
    };
  });
}
