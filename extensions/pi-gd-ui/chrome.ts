// Chat markers and working status in the style of pi-polish (MIT, © 2026 Thomas van Dongen)
import {
  AssistantMessageComponent,
  CustomEditor,
  UserMessageComponent,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Markdown, MouseRegion, Spacer, Text, truncateToWidth } from "@earendil-works/pi-tui";

const PROMPT = "❯";
const REPLY = "●";
const OSC133_START = "\x1b]133;A\x07";
const OSC133_END = "\x1b]133;B\x07\x1b]133;C\x07";
const patched = Symbol.for("pi-gd-ui.patched");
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

function patchOnce(proto: any, method: string, wrap: (original: Function) => Function): void {
  if (typeof proto?.[method] !== "function" || proto[method][patched]) return;
  const replacement: any = wrap(proto[method]);
  replacement[patched] = true;
  proto[method] = replacement;
}

// Pi has no public hook for message rows, so these wrap its message components in memory.
function patchMessages(): void {
  patchOnce(
    AssistantMessageComponent.prototype,
    "updateContent",
    (original) =>
      function (this: any, ...args: unknown[]) {
        // Reply text lines up behind the ● marker, like tool rows
        this.outputPad = Math.max(this.outputPad ?? 1, 2);
        original.apply(this, args);
        const children: any[] = this.contentContainer?.children ?? [];
        // Hidden thinking draws nothing instead of a label and spacers
        if (this.hideThinkingBlock)
          children.forEach((child, i) => {
            if (!(child instanceof MouseRegion) || !((child as any).child instanceof Text)) return;
            const spacer = [children[i + 1], children[i - 1]].find((c) => c instanceof Spacer);
            for (const row of [child, spacer]) if (row) row.render = () => [];
          });
        // Text blocks are the Markdown children without a default style; thinking blocks have one
        for (const child of children) {
          if (!(child instanceof Markdown) || (child as any).defaultTextStyle !== undefined)
            continue;
          if ((child as any)[patched]) continue;
          const render = child.render.bind(child);
          child.render = (width: number) => {
            const lines = [...render(width)];
            const first = lines.findIndex((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trim());
            if (first >= 0) lines[first] = markFirstLine(lines[first]!, REPLY);
            return lines;
          };
          (child as any)[patched] = true;
        }
      },
  );
  // Past prompts: one line with the ❯ marker instead of a padded three-line box
  patchOnce(
    UserMessageComponent.prototype,
    "rebuild",
    (original) =>
      function (this: any, ...args: unknown[]) {
        this.outputPad = Math.max(this.outputPad ?? 1, 2);
        return original.apply(this, args);
      },
  );
  patchOnce(
    UserMessageComponent.prototype,
    "render",
    (original) =>
      function (this: any, width: number) {
        const lines: string[] = original.call(this, width);
        if (lines.length < 3) return lines;
        const strip = (l: string) => l.replace(OSC133_START, "").replace(OSC133_END, "");
        const body = lines.slice(1, -1).map(strip);
        body[0] = OSC133_START + markFirstLine(body[0]!, `${DIM}${PROMPT}\x1b[22m`);
        body[body.length - 1] += OSC133_END;
        return body;
      },
  );
}

export function registerChrome(pi: ExtensionAPI): void {
  patchMessages();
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
