// Tool rows in the style of pi-polish (MIT, © 2026 Thomas van Dongen):
// https://github.com/Pringled/pi-extensions/tree/main/packages/pi-polish
import { readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, relative, resolve } from "node:path";
import {
  getLanguageFromPath,
  highlightCode,
  keyHint,
  type ExtensionAPI,
  type Theme,
  type ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  MouseRegion,
  stripTerminalSequences,
  Text,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
  type Component,
} from "@earendil-works/pi-tui";
import bash from "@shikijs/langs/shellscript";
import c from "@shikijs/langs/c";
import css from "@shikijs/langs/css";
import diff from "@shikijs/langs/diff";
import docker from "@shikijs/langs/docker";
import go from "@shikijs/langs/go";
import html from "@shikijs/langs/html";
import ini from "@shikijs/langs/ini";
import java from "@shikijs/langs/java";
import javascript from "@shikijs/langs/javascript";
import json from "@shikijs/langs/json";
import jsonc from "@shikijs/langs/jsonc";
import jsx from "@shikijs/langs/jsx";
import lua from "@shikijs/langs/lua";
import make from "@shikijs/langs/make";
import markdown from "@shikijs/langs/markdown";
import python from "@shikijs/langs/python";
import rust from "@shikijs/langs/rust";
import sql from "@shikijs/langs/sql";
import toml from "@shikijs/langs/toml";
import tsx from "@shikijs/langs/tsx";
import typescript from "@shikijs/langs/typescript";
import xml from "@shikijs/langs/xml";
import yaml from "@shikijs/langs/yaml";
import darkPlus from "@shikijs/themes/dark-plus";
import lightPlus from "@shikijs/themes/light-plus";
import { diffWordsWithSpace } from "diff";
import { createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";

const MARK = "●";
const DIFF_PREVIEW_LINES = 16;
const BG_RESET = "\x1b[49m";
const FG_RESET = "\x1b[39m";
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|bmp)$/i;

type Kind = "bash" | "read" | "search" | "list" | "tools" | "mcp" | "code" | "fetch" | "web";
const KIND_OF: Record<string, Kind> = {
  bash: "bash",
  read: "read",
  grep: "search",
  find: "search",
  ffgrep: "search",
  fffind: "search",
  "fff-multi-grep": "search",
  ls: "list",
  tool_search: "tools",
  codemode: "code",
  web_fetch: "fetch",
  web_search: "web",
};
const VERBS: Record<Kind, [done: string, running: string, one: string, many: string]> = {
  bash: ["Ran", "Running", "shell command", "shell commands"],
  read: ["Read", "Reading", "file", "files"],
  search: ["Searched", "Searching", "pattern", "patterns"],
  list: ["Listed", "Listing", "directory", "directories"],
  tools: ["Ran", "Running", "tool search", "tool searches"],
  mcp: ["Called", "Calling", "MCP tool", "MCP tools"],
  code: ["Ran", "Running", "codemode script", "codemode scripts"],
  fetch: ["Fetched", "Fetching", "page", "pages"],
  web: ["Searched", "Searching", "the web", "the web"],
};

function kindOf(toolName: string, args?: any): Kind | undefined {
  // Pi draws an image read's preview outside the renderer, so it keeps its own row
  if (toolName === "read" && IMAGE_FILE.test(String(args?.path ?? ""))) return undefined;
  return KIND_OF[toolName] ?? (toolName.startsWith("mcp__") ? "mcp" : undefined);
}

type Result = { content: Array<{ type: string; text?: string }>; details?: any };
interface Member {
  id: string;
  kind: Kind;
  toolName: string;
  args: any;
  label: string;
  done: boolean;
  error: boolean;
  latest?: string;
  result?: Result;
}
interface Group {
  members: Member[];
  started: number;
  timer?: NodeJS.Timeout;
  // A click overrides ctrl+o for this group until ctrl+o is toggled again
  open?: boolean;
  openUnder?: boolean;
}

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** A command's first line, without leading cds into cwd. */
function shortCommand(command: string, cwd: string): string {
  const rest = command
    .trim()
    .replace(/^(?:cd\s+(?:"[^"]*"|'[^']*'|\S+)[ \t]*(?:&&|;|\n)\s*)+/, (prefix) => {
      const [, quoted, separator] = [
        ...prefix.matchAll(/cd\s+("[^"]*"|'[^']*'|\S+)[ \t]*(&&|;|\n)/g),
      ].at(-1)!;
      const dir = quoted!.replace(/^["']|["']$/g, "");
      if (real(resolve(cwd, dir)) === real(resolve(cwd))) return "";
      return `cd ${isAbsolute(dir) ? `…/${basename(dir)}` : quoted}${separator === ";" ? ";" : " &&"} `;
    });
  return rest.split("\n")[0]!;
}

function resultText(result: Result): string {
  return result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");
}

function shortPath(path: unknown, cwd: string): string {
  const p = String(path ?? "?");
  const rel = relative(cwd, p);
  return rel && !rel.startsWith("..") && !rel.startsWith("/") ? rel : p;
}

function label(toolName: string, args: any, cwd: string): string {
  const where = args?.path ? ` in ${shortPath(args.path, cwd)}` : "";
  switch (toolName) {
    case "bash":
      return `$ ${shortCommand(String(args?.command ?? ""), cwd)}`;
    case "read":
      return `Read ${shortPath(args?.path, cwd)}`;
    case "grep":
    case "ffgrep":
      return `Search "${args?.pattern ?? ""}"${where}`;
    case "fff-multi-grep":
      return `Search ${(args?.patterns ?? []).map((p: string) => `"${p}"`).join(", ")}${where}`;
    case "find":
    case "fffind":
      return `Find "${args?.pattern ?? ""}"${where}`;
    case "web_fetch":
      return `Fetch ${args?.url ?? ""}`;
    case "web_search":
      return `Search the web "${args?.query ?? ""}"`;
    case "tool_search":
      return `Search tools "${args?.query ?? ""}"`;
    case "ls":
      return `List ${args?.path ? shortPath(args.path, cwd) : "."}`;
    case "codemode": {
      const first = String(args?.code ?? "")
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith("//"));
      return `codemode${first ? ` ${first}` : ""}`;
    }
    default: {
      const [, server, ...tool] = toolName.split("__");
      const first = Object.values(args ?? {}).find((v) => typeof v === "string") as
        | string
        | undefined;
      return `${server}/${tool.join("__")}${first ? ` "${first.split("\n")[0]}"` : ""}`;
    }
  }
}

function summary(group: Group, running: boolean): string {
  const counts = new Map<Kind, number>();
  for (const m of group.members) counts.set(m.kind, (counts.get(m.kind) ?? 0) + 1);
  const text = [...counts]
    .map(([kind, n]) => {
      const [done, active, one, many] = VERBS[kind];
      const noun =
        kind === "web" ? `the web${n > 1 ? ` ${n} times` : ""}` : `${n} ${n === 1 ? one : many}`;
      return `${(running ? active : done).toLowerCase()} ${noun}`;
    })
    .join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function clip(lines: string[]): [shown: string, more: string] {
  return [
    lines.slice(0, 60).join("\n"),
    lines.length > 60 ? `... ${lines.length - 60} more lines` : "",
  ];
}

function expandedBody(theme: Theme, text: string): string {
  const [shown, more] = clip(text.split("\n"));
  return (
    "  " +
    theme.fg("toolOutput", shown).replace(/\n/g, "\n  ") +
    (more ? `\n${theme.fg("dim", more)}` : "")
  );
}

// Shiki (TextMate grammars, as in VS Code) with Dark+ or Light+. C++ is left out: its grammar takes
// about half a second to compile on first use and would freeze the screen; Pi's highlighter covers it.
const SHIKI_LANGS = [
  bash,
  c,
  css,
  diff,
  docker,
  go,
  html,
  ini,
  java,
  javascript,
  json,
  jsonc,
  jsx,
  lua,
  make,
  markdown,
  python,
  rust,
  sql,
  toml,
  tsx,
  typescript,
  xml,
  yaml,
];
const EXT_TO_LANG: Record<string, string> = {
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  fish: "shellscript",
  css: "css",
  c: "c",
  h: "c",
  diff: "diff",
  patch: "diff",
  go: "go",
  html: "html",
  htm: "html",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  java: "java",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "jsonc",
  jsx: "jsx",
  lua: "lua",
  mk: "make",
  md: "markdown",
  py: "python",
  pyi: "python",
  rs: "rust",
  sql: "sql",
  toml: "toml",
  tsx: "tsx",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  xml: "xml",
  yml: "yaml",
  yaml: "yaml",
};
const FILE_TO_LANG: Record<string, string> = {
  Dockerfile: "docker",
  Makefile: "make",
  makefile: "make",
};
// Dark+ and Light+ leave Python calls and attributes uncolored because VS Code gets those from Pylance
const withPythonRules = (theme: any, name: string, call: string, attribute: string) => ({
  ...theme,
  name,
  tokenColors: [
    ...theme.tokenColors,
    { scope: ["meta.function-call.generic"], settings: { foreground: call } },
    { scope: ["meta.attribute"], settings: { foreground: attribute } },
  ],
});
const SHIKI_THEMES = [
  withPythonRules(darkPlus, "dark-plus-pi", "#DCDCAA", "#9CDCFE"),
  withPythonRules(lightPlus, "light-plus-pi", "#795E26", "#001080"),
];
let shiki: HighlighterCore | undefined;

/** Slightly brighter and more saturated than stock Dark+, which reads as muddy on a terminal. */
function brighten(hex: string): [number, number, number] {
  // Saturation cannot lift Dark+'s gray foreground, so it maps straight to near-white
  if (hex.toUpperCase().startsWith("#D4D4D4")) return [238, 238, 238];
  const n = Number.parseInt(hex.slice(1, 7), 16);
  let [r, g, b] = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let sat = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  sat = Math.min(1, sat * 1.4);
  // Lightening an already light color washes it out, so only darker ones get it
  if (l < 0.65) l = Math.min(0.72, l * 1.12);
  const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
  const p = 2 * l - q;
  const hue = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    return x < 1 / 6
      ? p + (q - p) * 6 * x
      : x < 1 / 2
        ? q
        : x < 2 / 3
          ? p + (q - p) * (2 / 3 - x) * 6
          : p;
  };
  [r, g, b] = sat === 0 ? [l, l, l] : [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)];
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

const rgb = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

const PALETTES = {
  dark: {
    shikiTheme: "dark-plus-pi",
    adjust: brighten,
    defaultFg: "#D4D4D4",
    typeFg: "#4EC9B0",
    variableFg: "#9CDCFE",
    addedBg: "\x1b[48;2;13;46;16m",
    removedBg: "\x1b[48;2;63;12;16m",
    addedWordBg: "\x1b[48;2;31;95;38m",
    removedWordBg: "\x1b[48;2;122;30;36m",
    addedGutter: "\x1b[38;2;120;200;120m",
    removedGutter: "\x1b[38;2;230;120;120m",
  },
  light: {
    shikiTheme: "light-plus-pi",
    adjust: rgb,
    defaultFg: "#000000",
    typeFg: "#267F99",
    variableFg: "#001080",
    addedBg: "\x1b[48;2;230;255;236m",
    removedBg: "\x1b[48;2;255;235;233m",
    addedWordBg: "\x1b[48;2;171;242;188m",
    removedWordBg: "\x1b[48;2;255;206;203m",
    addedGutter: "\x1b[38;2;26;127;55m",
    removedGutter: "\x1b[38;2;207;34;46m",
  },
};
type Palette = (typeof PALETTES)["dark"];
const PY_BUILTIN_TYPES = new Set([
  "bool",
  "bytearray",
  "bytes",
  "complex",
  "dict",
  "float",
  "frozenset",
  "int",
  "list",
  "object",
  "set",
  "str",
  "tuple",
  "type",
]);

/** Imported module names and aliases, from the snippet and the file on disk. */
function pythonModules(code: string, path: string): Set<string> {
  let source = code;
  try {
    source += `\n${readFileSync(resolve(path), "utf8")}`;
  } catch {}
  const names = new Set<string>();
  for (const m of source.matchAll(/^\s*import\s+([\w., ]+)/gm)) {
    for (const item of m[1]!.split(",")) {
      const [mod, alias] = item.trim().split(/\s+as\s+/);
      if (mod) names.add(alias ?? mod.split(".")[0]!);
    }
  }
  for (const m of source.matchAll(/^\s*from\s+([\w.]+)\s+import/gm))
    names.add(m[1]!.split(".")[0]!);
  return names;
}

/** Shiki-highlighted lines, or undefined so Pi's own highlighter takes over. */
function shikiLines(code: string, path: string, palette: Palette): string[] | undefined {
  const name = path.split("/").pop() ?? "";
  const lang = FILE_TO_LANG[name] ?? EXT_TO_LANG[name.split(".").pop()?.toLowerCase() ?? ""];
  if (!lang || !shiki) return undefined;
  try {
    const modules = lang === "python" ? pythonModules(code, path) : undefined;
    const paint = (hex: string, text: string, italic = false) => {
      const [r, g, b] = palette.adjust(hex);
      return `\x1b[38;2;${r};${g};${b}m${italic ? "\x1b[3m" : ""}${text}${italic ? "\x1b[23m" : ""}\x1b[39m`;
    };
    const { defaultFg, typeFg, variableFg } = palette;
    return shiki.codeToTokensBase(code, { lang, theme: palette.shikiTheme }).map((line) =>
      line
        .map((token) => {
          const color = token.color ?? defaultFg;
          // Python names the grammar leaves unscoped: color them like an editor with a language server
          if (modules && color.toUpperCase().startsWith(defaultFg))
            return token.content.replace(/[A-Za-z_]\w*|[^A-Za-z_]+/g, (part) => {
              if (!/^[A-Za-z_]/.test(part)) return paint(defaultFg, part);
              if (modules.has(part) || PY_BUILTIN_TYPES.has(part)) return paint(typeFg, part);
              return paint(variableFg, part);
            });
          return paint(color, token.content, Boolean((token.fontStyle ?? 0) & 1));
        })
        .join(""),
    );
  } catch {
    return undefined;
  }
}

type Span = [number, number];

/** Changed-word column spans of a replaced line, or undefined when the lines share too little. */
function changedSpans(before: string, after: string): [Span[], Span[]] | undefined {
  const removed: Span[] = [];
  const added: Span[] = [];
  let [b, a, same] = [0, 0, 0];
  const push = (spans: Span[], source: string, start: number, end: number) => {
    const last = spans.at(-1);
    if (last && /^\s*$/.test(source.slice(last[1], start))) last[1] = end;
    else spans.push([start, end]);
  };
  for (const part of diffWordsWithSpace(before, after)) {
    const n = part.value.length;
    if (part.removed) push(removed, before, b, (b += n));
    else if (part.added) push(added, after, a, (a += n));
    else {
      b += n;
      a += n;
      same += part.value.trim().length;
    }
  }
  if (same < 0.3 * Math.max(before.trim().length, after.trim().length)) return undefined;
  return [removed, added];
}

/** Background on the given visible columns of an ANSI line, surviving resets inside them. */
function withBackground(line: string, spans: Span[], on: string, off: string): string {
  let out = "";
  let col = 0;
  let inside = false;
  for (let i = 0; i < line.length;) {
    const esc = /^\x1b\[[0-9;]*m/.exec(line.slice(i));
    if (esc) {
      out += esc[0] + (inside && /^\x1b\[0?m$/.test(esc[0]) ? on : "");
      i += esc[0].length;
      continue;
    }
    const want = spans.some(([start, end]) => col >= start && col < end);
    if (want !== inside) {
      out += want ? on : off;
      inside = want;
    }
    out += line[i++];
    col++;
  }
  return inside ? out + off : out;
}

/** Pi's "+12 text" diff lines with syntax highlighting and full-width added/removed bands. */
class DiffView implements Component {
  private lines: string[];
  private theme: Theme;
  private footer: string | undefined;
  private highlighted: string[];
  private palette: Palette;
  private cache?: { width: number; lines: string[] };

  constructor(lines: string[], theme: Theme, footer: string | undefined, path: string) {
    this.lines = lines;
    this.theme = theme;
    this.footer = footer;
    const palette = (this.palette = PALETTES[theme.appearance === "light" ? "light" : "dark"]);
    const bodies = lines.map((line) =>
      (/^[+\- ]\s*\d*\s(.*)$/.exec(line)?.[1] ?? line.slice(1)).replace(/\t/g, "    "),
    );
    const lang = getLanguageFromPath(path);
    // Highlight each side as one snippet so multi-line strings color correctly
    const side = (skip: string) => {
      const index = lines.flatMap((line, i) => (line[0] === skip ? [] : [i]));
      const code = index.map((i) => bodies[i]).join("\n");
      const highlighted =
        shikiLines(code, path, palette) ?? (lang ? highlightCode(code, lang) : []);
      return highlighted.length === index.length
        ? new Map(index.map((i, k) => [i, highlighted[k]!]))
        : undefined;
    };
    const [before, after] = [side("+"), side("-")];
    this.highlighted = bodies.map(
      (body, i) => (lines[i]![0] === "-" ? before : after)?.get(i) ?? theme.fg("toolTitle", body),
    );
    for (let i = 0; i < lines.length;) {
      if (lines[i]![0] !== "-") {
        i++;
        continue;
      }
      let removedEnd = i;
      while (lines[removedEnd]?.[0] === "-") removedEnd++;
      let addedEnd = removedEnd;
      while (lines[addedEnd]?.[0] === "+") addedEnd++;
      for (let k = 0; k < Math.min(removedEnd - i, addedEnd - removedEnd); k++) {
        const [r, a] = [i + k, removedEnd + k];
        const spans = changedSpans(bodies[r]!, bodies[a]!);
        if (!spans) continue;
        this.highlighted[r] = withBackground(
          this.highlighted[r]!,
          spans[0],
          palette.removedWordBg,
          palette.removedBg,
        );
        this.highlighted[a] = withBackground(
          this.highlighted[a]!,
          spans[1],
          palette.addedWordBg,
          palette.addedBg,
        );
      }
      i = addedEnd;
    }
  }

  render(width: number): string[] {
    if (this.cache?.width === width) return this.cache.lines;
    const { addedBg, removedBg, addedGutter, removedGutter } = this.palette;
    const lines = this.lines.map((line, i) => {
      const sign = line[0];
      const num = /^[+\- ](\s*\d*)\s/.exec(line)?.[1] ?? "";
      const gutterText = `    ${num} ${sign === " " ? " " : sign} `;
      const gutter =
        sign === "+"
          ? addedGutter + gutterText + FG_RESET
          : sign === "-"
            ? removedGutter + gutterText + FG_RESET
            : this.theme.fg("dim", gutterText);
      const inner = Math.max(10, width - 2);
      const text = truncateToWidth(gutter + this.highlighted[i], inner);
      if (sign === " ") return text;
      const bg = sign === "+" ? addedBg : removedBg;
      const pad = " ".repeat(Math.max(0, inner - visibleWidth(text)));
      return `${bg}${text.replace(/\x1b\[0?m/g, (m) => m + bg)}${pad}${BG_RESET}`;
    });
    if (this.footer) lines.push(truncateToWidth(this.footer, width));
    this.cache = { width, lines };
    return lines;
  }

  invalidate(): void {
    this.cache = undefined;
  }
}

const lineCount = (n: number) => `${n} line${n === 1 ? "" : "s"}`;
const empty = () => new Container();

function errorText(theme: Theme, text: string, expanded: boolean): Text {
  const lines = text.trim().split("\n");
  const body = expanded
    ? lines.join("\n    ")
    : lines[0] +
      (lines.length > 1 ? theme.fg("dim", `  (${keyHint("app.tools.expand", "details")})`) : "");
  return new Text(theme.fg("error", `  └ ${body}`), 0, 0);
}

/** Lines cut to the width instead of wrapping; the first keeps its suffix in view. */
function oneLine(lines: string[], suffix = ""): Component {
  return {
    invalidate() {},
    render: (width) =>
      lines.map((line, i) =>
        i === 0
          ? truncateToWidth(line, Math.max(10, width - visibleWidth(suffix))) + suffix
          : truncateToWidth(line, width),
      ),
  };
}

export async function registerTranscript(pi: ExtensionAPI): Promise<void> {
  shiki ??= await createHighlighterCore({
    themes: SHIKI_THEMES,
    langs: SHIKI_LANGS,
    engine: createOnigurumaEngine(import("shiki/wasm")),
  }).catch(() => undefined);
  const cwd = process.cwd();
  const groupOf = new Map<string, Group>();
  const rowInvalidate = new Map<string, () => void>();
  const ownResult = new Map<string, NonNullable<ToolRenderers["renderResult"]>>();
  let current: Group | undefined;
  let live = false;
  // Pi draws history rows before session_start groups them
  let ready = false;

  const refresh = (group: Group) => {
    for (const m of group.members) rowInvalidate.get(m.id)?.();
  };
  const tick = (group: Group) => {
    const running = group.members.some((m) => !m.done);
    if (running && !group.timer)
      group.timer = setInterval(() => rowInvalidate.get(group.members[0]!.id)?.(), 1000);
    if (!running && group.timer) {
      clearInterval(group.timer);
      group.timer = undefined;
    }
  };
  const assign = (id: string, toolName: string, args: any, kind: Kind, result?: any): Group => {
    current ??= { members: [], started: Date.now() };
    current.members.push({
      id,
      kind,
      toolName,
      args,
      label: label(toolName, args, cwd),
      done: Boolean(result),
      error: Boolean(result?.isError),
      result,
    });
    groupOf.set(id, current);
    return current;
  };
  const reset = () => {
    for (const g of new Set(groupOf.values())) clearInterval(g.timer);
    groupOf.clear();
    current = undefined;
    ready = false;
  };

  pi.on("session_start", async (_event, ctx) => {
    reset();
    const branch = ctx.sessionManager.getBranch();
    const results = new Map<string, any>(
      branch.flatMap((e: any) =>
        e.type === "message" && e.message.role === "toolResult"
          ? [[e.message.toolCallId, e.message]]
          : [],
      ),
    );
    for (const entry of branch) {
      if (entry.type !== "message") continue;
      const msg = entry.message as any;
      if (msg.role === "user") current = undefined;
      if (msg.role !== "assistant") continue;
      for (const part of msg.content ?? []) {
        if (part.type === "text" && part.text.trim()) current = undefined;
        if (part.type !== "toolCall") continue;
        const kind = kindOf(part.name, part.arguments);
        const result = results.get(part.id);
        // An interrupted call keeps its own row instead of reading as finished
        if (kind && result) assign(part.id, part.name, part.arguments, kind, result);
        else current = undefined;
      }
    }
    current = undefined;
    ready = true;
    for (const invalidate of rowInvalidate.values()) invalidate();
    if (ctx.hasUI) {
      // History rows were drawn before they were grouped; a full redraw clears their stale lines
      ctx.ui.setWidget("pi-gd-ui-redraw", (tui) => {
        setTimeout(() => {
          ctx.ui.setWidget("pi-gd-ui-redraw", undefined);
          tui.requestRender(true);
        }, 0);
        return new Container();
      });
    }
  });
  pi.on("agent_start", async () => {
    live = true;
    current = undefined;
  });
  pi.on("agent_end", async () => {
    live = false;
    current = undefined;
    for (const invalidate of rowInvalidate.values()) invalidate();
  });
  pi.on("message_end", async (event) => {
    const msg = event.message as any;
    if (
      msg.role === "assistant" &&
      (msg.content ?? []).some((c: any) => c.type === "text" && c.text.trim())
    )
      current = undefined;
  });
  pi.on("tool_execution_start", async (event) => {
    // A codemode script's nested calls show inside its own row
    if (event.parentToolCallId) return;
    const kind = kindOf(event.toolName, event.args);
    if (!kind) {
      current = undefined;
      return;
    }
    const group = assign(event.toolCallId, event.toolName, event.args, kind);
    tick(group);
    refresh(group);
  });
  pi.on("tool_execution_update", async (event) => {
    const member = groupOf.get(event.toolCallId)?.members.find((m) => m.id === event.toolCallId);
    if (member?.kind !== "bash") return;
    const text = (event.partialResult?.content ?? []).map((c: any) => c.text ?? "").join("");
    const latest = text
      .split("\n")
      .map((line: string) =>
        (
          stripTerminalSequences(line)
            .split("\r")
            .filter((part) => part.trim())
            .at(-1) ?? ""
        )
          .replace(/\p{Cc}/gu, " ")
          .trim(),
      )
      .filter(Boolean)
      .at(-1);
    if (latest) member.latest = latest;
  });
  pi.on("tool_execution_end", async (event) => {
    const group = groupOf.get(event.toolCallId);
    const member = group?.members.find((m) => m.id === event.toolCallId);
    if (!group || !member) return;
    member.done = true;
    member.error = event.isError;
    member.result = event.result;
    tick(group);
    refresh(group);
  });
  pi.on("session_shutdown", async () => reset());

  const memberLines = (m: Member, theme: Theme, width: number): string[] => {
    const source =
      m.toolName === "bash"
        ? m.args?.command
        : m.toolName === "codemode"
          ? m.args?.code
          : undefined;
    const command =
      source === undefined
        ? m.label
        : `${m.toolName === "bash" ? "$ " : ""}${String(source).trim()}`;
    const [shown, more] = clip(command.split("\n"));
    const lines = wrapTextWithAnsi(theme.fg("toolTitle", shown + (more && `\n${more}`)), width);
    if (!m.result)
      return m.latest ? [...lines, ...wrapTextWithAnsi(theme.fg("dim", m.latest), width)] : lines;
    const own = ownResult.get(m.toolName);
    if (own) {
      const context = {
        args: m.args,
        toolCallId: m.id,
        invalidate() {},
        lastComponent: undefined,
        state: {},
        cwd,
        executionStarted: true,
        argsComplete: true,
        isPartial: false,
        expanded: true,
        showImages: true,
        isError: m.error,
        outputPad: 0,
      };
      const rendered = own(
        m.result as any,
        { expanded: true, isPartial: false },
        theme,
        context as any,
      ).render(width);
      return [
        ...lines,
        ...rendered.slice(rendered.findIndex((line) => visibleWidth(line.trim()) > 0)),
      ];
    }
    const output = resultText(m.result)
      .trimEnd()
      .replace(/\n{3,}/g, "\n\n")
      .split("\n");
    return [
      ...lines,
      ...output.flatMap((line) =>
        wrapTextWithAnsi(theme.fg(m.error ? "error" : "toolOutput", line), width),
      ),
    ];
  };

  const tree = (group: Group, theme: Theme): Component => ({
    invalidate() {},
    render(width) {
      const running = group.members.some((m) => !m.done);
      const failed = group.members.filter((m) => m.error).length;
      const elapsed = running
        ? theme.fg("dim", ` · ${Math.round((Date.now() - group.started) / 1000)}s`)
        : "";
      const head =
        theme.fg(failed ? "error" : running ? "accent" : "success", `${MARK} `) +
        theme.fg("toolTitle", `${summary(group, running)}${running ? "…" : ""}`) +
        elapsed +
        (failed ? theme.fg("error", ` · ${failed} failed`) : "");
      const lines = [truncateToWidth(head, width)];
      group.members.forEach((m, i) => {
        const last = i === group.members.length - 1;
        const mark = theme.fg(m.error ? "error" : m.done ? "success" : "accent", `${MARK} `);
        memberLines(m, theme, Math.max(10, width - 6)).forEach((line, j) => {
          const branch = j === 0 ? (last ? "└ " : "├ ") : last ? "  " : "│ ";
          lines.push(`  ${theme.fg("dim", branch)}${j === 0 ? mark : "  "}${line}`);
        });
      });
      return lines;
    },
  });

  const shown = (group: Group, expanded?: boolean) =>
    group.open !== undefined && group.openUnder === Boolean(expanded)
      ? group.open
      : Boolean(expanded);
  const clickable = (group: Group, row: Component, expanded?: boolean): Component =>
    new MouseRegion(row, (event) => {
      if (event.type !== "click" || event.button !== "left") return undefined;
      group.open = !shown(group, expanded);
      group.openUnder = Boolean(expanded);
      refresh(group);
      return { handled: true };
    });

  /** The group's first row draws the whole group; the others draw nothing. */
  const renderGrouped = (theme: Theme, context: any): Component | undefined => {
    rowInvalidate.set(context.toolCallId, context.invalidate);
    const group = groupOf.get(context.toolCallId);
    if (!group) {
      const groupable = kindOf(String(context.toolName ?? ""), context.args) !== undefined;
      // Live rows wait for tool_execution_start to place them
      return groupable && (live || !ready) ? empty() : undefined;
    }
    if (group.members[0]!.id !== context.toolCallId) return empty();
    if (shown(group, context.expanded))
      return clickable(group, tree(group, theme), context.expanded);
    const running = group.members.some((m) => !m.done);
    const failed = group.members.filter((m) => m.error).length;
    const failNote = failed ? theme.fg("error", ` · ${failed} failed`) : "";
    if (running) {
      const secs = Math.round((Date.now() - group.started) / 1000);
      const active = [...group.members].reverse().find((m) => !m.done) ?? group.members.at(-1)!;
      const head =
        theme.fg(secs % 2 ? "dim" : "accent", `${MARK} `) +
        theme.fg("toolTitle", `${summary(group, true)}…`) +
        theme.fg("dim", ` · ${secs}s`) +
        failNote;
      const latest = active.latest ? [theme.fg("dim", `    ${active.latest}`)] : [];
      return oneLine([head, theme.fg("dim", `  └ ${active.label}`), ...latest]);
    }
    const mark = failed ? theme.fg("error", `${MARK} `) : "  ";
    const head = mark + theme.fg("dim", summary(group, false));
    const firstFailed = group.members.find((m) => m.error);
    const reason = firstFailed
      ? resultText(firstFailed.result)
          .split("\n")
          .map((line) =>
            stripTerminalSequences(line)
              .replace(/\p{Cc}/gu, " ")
              .trim(),
          )
          .find(Boolean)
      : undefined;
    const detail = firstFailed
      ? [theme.fg("error", `  └ ${firstFailed.label}${reason ? ` — ${reason}` : ""}`)]
      : [];
    return clickable(group, oneLine([head, ...detail], failNote), context.expanded);
  };

  const status = (context: {
    isPartial?: boolean;
    isError?: boolean;
    executionStarted?: boolean;
  }) => {
    if (context.isError) return "error";
    if (context.executionStarted && context.isPartial) return "accent";
    if (!context.executionStarted && live) return "dim";
    return "success";
  };
  const dot = (theme: Theme, context: any) => theme.fg(status(context), `${MARK} `);

  const groupedTool = (toolName: string): ToolRenderers => ({
    renderShell: "self",
    renderCall(args: any, theme, context) {
      const grouped = renderGrouped(theme, { ...context, toolName });
      if (grouped) return grouped;
      const source =
        toolName === "bash" ? args?.command : toolName === "codemode" ? args?.code : undefined;
      const lines =
        context.expanded && source !== undefined
          ? String(source ?? "")
              .trim()
              .split("\n")
          : undefined;
      const [body, more] = lines ? clip(lines) : [];
      const text = lines
        ? `${toolName === "bash" ? "$ " : "codemode\n"}${body}${more && `\n${more}`}`
        : truncateToWidth(label(toolName, args, cwd), 400);
      const done = status(context) === "success";
      const mark = done ? "  " : dot(theme, context);
      return {
        invalidate() {},
        render: (width: number) =>
          wrapTextWithAnsi(text, Math.max(10, width - 2)).map(
            (line, i) => (i === 0 ? mark : "  ") + theme.fg(done ? "dim" : "toolTitle", line),
          ),
      };
    },
    renderResult(result, { expanded }, theme, context) {
      if (groupOf.has(context.toolCallId)) return empty();
      if (context.isError) return errorText(theme, resultText(result as Result), expanded);
      const own = ownResult.get(toolName);
      if (expanded && own) return own(result, { expanded, isPartial: false }, theme, context);
      return expanded ? new Text(expandedBody(theme, resultText(result as Result)), 0, 0) : empty();
    },
  });

  const fileTool = (
    verb: string,
    diffOf: (result: any, args: any) => [stats: string, lines: string[]],
  ): ToolRenderers => ({
    renderShell: "self",
    renderCall(args: any, theme, context) {
      return new Text(
        dot(theme, context) + theme.fg("toolTitle", `${verb} ${shortPath(args?.path, cwd)}`),
        0,
        0,
      );
    },
    renderResult(result, { expanded, isPartial }, theme, context) {
      if (isPartial) return empty();
      if (context.isError) return errorText(theme, resultText(result as Result), expanded);
      const args = context.args as any;
      const [stats, lines] = diffOf(result, args);
      const visible = expanded ? lines : lines.slice(0, DIFF_PREVIEW_LINES);
      const more = lines.length - visible.length;
      const footer =
        more > 0
          ? theme.fg("dim", `    … +${more} lines (${keyHint("app.tools.expand", "expand")})`)
          : undefined;
      const box = new Container();
      box.addChild(new Text(theme.fg("dim", `  └ ${stats}`), 0, 0));
      box.addChild(new DiffView(visible, theme, footer, String(args?.path ?? "")));
      return box;
    },
  });

  const fileRenderers: Record<string, ToolRenderers> = {
    edit: fileTool("Update", (result) => {
      const diff = String(result.details?.diff ?? "")
        .split("\n")
        .filter(Boolean);
      const added = diff.filter((l) => l.startsWith("+")).length;
      const removed = diff.filter((l) => l.startsWith("-")).length;
      return [`Added ${lineCount(added)}, removed ${lineCount(removed)}`, diff];
    }),
    write: fileTool("Write", (_result, args) => {
      const lines = String(args?.content ?? "")
        .replace(/\n$/, "")
        .split("\n");
      const width = String(lines.length).length;
      return [
        `Wrote ${lineCount(lines.length)}`,
        lines.map((line, i) => `+${String(i + 1).padStart(width)} ${line}`),
      ];
    }),
  };

  // Other tools keep their own drawing, without Pi's colored box, indented under the status dot
  type Framed = Component & { inner: Component };
  const frame = (inner: Component, mark: string): Framed => ({
    inner,
    invalidate: () => inner.invalidate(),
    render: (width) =>
      inner.render(Math.max(10, width - 2)).map((line, i) => (i === 0 ? mark : "  ") + line),
  });
  const unframed = <C extends { lastComponent?: Component }>(context: C): C => ({
    ...context,
    lastComponent: (context.lastComponent as Framed | undefined)?.inner,
  });
  const otherTool = (toolName: string, own: ToolRenderers): ToolRenderers => ({
    renderShell: "self",
    renderCall(args: any, theme, context) {
      const mark = status(context) === "success" ? "  " : dot(theme, context);
      const first = Object.values(args ?? {}).find((v) => typeof v === "string") as
        | string
        | undefined;
      const fallback = () =>
        new Text(
          theme.fg("toolTitle", theme.bold(toolName)) +
            (first ? theme.fg("dim", ` ${first.split("\n")[0]}`) : ""),
          0,
          0,
        );
      return frame(
        own.renderCall ? own.renderCall(args, theme, unframed(context)) : fallback(),
        mark,
      );
    },
    renderResult(result, options, theme, context) {
      if (own.renderResult)
        return frame(own.renderResult(result, options, theme, unframed(context)), "  ");
      const text = resultText(result as Result);
      return options.expanded && text
        ? frame(new Text(expandedBody(theme, text), 0, 0), "  ")
        : empty();
    },
  });

  pi.registerToolRenderer((toolName, next) => {
    if (fileRenderers[toolName]) return fileRenderers[toolName];
    const own = next();
    if (KIND_OF[toolName] || toolName.startsWith("mcp__")) {
      if (own?.renderResult) ownResult.set(toolName, own.renderResult);
      return groupedTool(toolName);
    }
    // Tools that draw their own frame already fit in
    return own && own.renderShell !== "self" ? otherTool(toolName, own) : own;
  });
}
