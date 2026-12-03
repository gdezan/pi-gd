// Working status and prompt marker in the style of pi-polish (MIT, © 2026 Thomas van Dongen)
import {
  CustomEditor,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";

const PROMPT = "❯";
const ORANGE = "\x1b[38;2;217;119;87m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";
// ✱ rather than ✳, which Windows Terminal draws as a green emoji
const SPINNER = ["·", "✢", "✱", "✶", "✻", "✽", "✻", "✶", "✱", "✢"].map(
  (frame) => `${ORANGE}${frame}${RESET}`,
);
const LEADING_PAD = /^((?:\x1b\[[0-9;]*m|\x1b\][^\x07]*\x07)*) {2}/;
const PHASES: Record<string, string> = {
  bash: "Running",
  read: "Reading",
  edit: "Editing",
  write: "Writing",
  grep: "Searching",
  find: "Searching",
  ffgrep: "Searching",
  fffind: "Searching",
  "fff-multi-grep": "Searching",
  web_search: "Searching the web",
  ask_user_question: "Waiting for your answer",
};

const markFirstLine = (line: string, marker: string) =>
  line.replace(LEADING_PAD, (_match, escapes: string) => `${escapes}${marker} `);
const fmtTokens = (n: number) => (n < 1000 ? `${n}` : `${(n / 1000).toFixed(1)}k`);

export function registerChrome(pi: ExtensionAPI): void {
  let started = 0;
  let tokens = 0;
  let streamed = 0;
  let phase = "Thinking";
  let timer: NodeJS.Timeout | undefined;
  let turnLine: string | undefined;
  let redrawTurn = () => {};
  let restoreEditor = () => {};

  const show = (ctx: ExtensionContext) => {
    const secs = Math.round((Date.now() - started) / 1000);
    const stats = `(${secs}s · ↓ ${fmtTokens(tokens + Math.round(streamed / 4))} tokens)`;
    ctx.ui.setWorkingMessage(`${ORANGE}${phase}…${RESET} ${DIM}${stats}${RESET}`);
  };
  const showTurn = (line: string | undefined) => {
    turnLine = line;
    redrawTurn();
  };

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    ctx.ui.setWorkingIndicator({ frames: SPINNER, intervalMs: 120 });
    turnLine = undefined;
    // Set once and updated in place, so it stays where the working line was
    ctx.ui.setWidget("pi-gd-ui-turn", (tui, theme) => {
      redrawTurn = () => tui.requestRender();
      return {
        invalidate() {},
        render: (width: number) =>
          turnLine ? [truncateToWidth(theme.fg("dim", turnLine), width)] : [],
      };
    });
    const previous = ctx.ui.getEditorComponent();
    const factory: NonNullable<ReturnType<typeof ctx.ui.getEditorComponent>> = (
      tui,
      theme,
      keybindings,
    ) => {
      const editor: any =
        previous?.(tui, theme, keybindings) ?? new CustomEditor(tui, theme, keybindings);
      const render = editor.render.bind(editor);
      editor.render = (width: number) => {
        // Pi may apply its own padding setting after creation
        editor.paddingX = 2;
        const lines: string[] = render(width);
        if (lines.length > 1) lines[1] = markFirstLine(lines[1]!, PROMPT);
        return lines;
      };
      return editor;
    };
    ctx.ui.setEditorComponent(factory);
    restoreEditor = () => {
      if (ctx.ui.getEditorComponent() === factory) ctx.ui.setEditorComponent(previous);
    };
  });

  pi.on("agent_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    showTurn(undefined);
    started = Date.now();
    tokens = 0;
    streamed = 0;
    phase = "Thinking";
    show(ctx);
    clearInterval(timer);
    timer = setInterval(() => show(ctx), 1000);
  });
  pi.on("message_update", (event) => {
    if (event.message.role !== "assistant") return;
    const parts: any[] = event.message.content ?? [];
    const last = parts.at(-1);
    phase =
      last?.type === "text"
        ? "Responding"
        : last?.type === "toolCall"
          ? "Preparing a tool call"
          : "Thinking";
    streamed = parts.reduce((n, c) => n + (c.text?.length ?? c.thinking?.length ?? 0), 0);
  });
  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    tokens += event.message.usage?.output ?? 0;
    streamed = 0;
  });
  pi.on("tool_execution_start", (event, ctx) => {
    if (ctx.mode !== "tui" || event.parentToolCallId) return;
    phase =
      PHASES[event.toolName] ??
      (event.toolName.startsWith("mcp__") ? "Calling" : `Running ${event.toolName}`);
    show(ctx);
  });
  pi.on("tool_execution_end", () => {
    phase = "Thinking";
  });
  pi.on("agent_end", (_event, ctx) => {
    clearInterval(timer);
    timer = undefined;
    if (ctx.mode !== "tui") return;
    ctx.ui.setWorkingMessage();
    const secs = Math.round((Date.now() - started) / 1000);
    const took = secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
    const done = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    showTurn(`✻ Worked for ${took} · done ${done}`);
  });
  pi.on("session_tree", () => showTurn(undefined));
  pi.on("session_shutdown", () => {
    clearInterval(timer);
    restoreEditor();
  });
}
