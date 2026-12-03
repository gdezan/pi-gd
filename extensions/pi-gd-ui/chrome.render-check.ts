import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

// Run with Node's type stripping. An optional first argument selects the installed Pi package.
const root = process.argv[2]
  ? resolve(process.argv[2])
  : dirname(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))));
const entries: Record<string, string> = {
  "@earendil-works/pi-coding-agent": pathToFileURL(join(root, "dist/index.js")).href,
  "@earendil-works/pi-tui": pathToFileURL(join(root, "../pi-tui/dist/index.js")).href,
};
// chrome.ts must patch the components of the Pi under test, not this repo's dev dependency
registerHooks({
  resolve: (specifier, context, next) =>
    entries[specifier] ? { url: entries[specifier], shortCircuit: true } : next(specifier, context),
});
const { AssistantMessageComponent, UserMessageComponent, initTheme } = await import(
  entries["@earendil-works/pi-coding-agent"]!
);
const { MouseRegion, visibleWidth } = await import(entries["@earendil-works/pi-tui"]!);
const { registerChrome } = await import("./chrome.ts");
initTheme("dark");

const handlers: Function[] = [];
registerChrome({
  on: (name: string, handler: Function) => name === "message_update" && handlers.push(handler),
} as never);

let now = 0;
Date.now = () => now;
const thinking = (value: string) => ({ type: "thinking", thinking: value });
const text = (value: string) => ({ type: "text", text: value });
let stamp = 1;
const assistant = (content: unknown[]) => ({
  role: "assistant",
  content,
  timestamp: stamp++,
  stopReason: "stop",
  api: "openai-completions",
  provider: "fixture",
  model: "fixture",
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
});
const feed = (message: any, type: string, contentIndex: number, at: number) => {
  now = at;
  const event = { type: "message_update", message, assistantMessageEvent: { type, contentIndex } };
  for (const handler of handlers) handler(event, { mode: "tui" });
};
const render = (component: any, width = 80) => {
  const lines: string[] = component.render(width);
  for (const line of lines) assert.ok(visibleWidth(line) <= width, `row exceeds ${width} cells`);
  return lines.map((line) => stripVTControlCharacters(line).trimEnd()).filter((l) => l.trim());
};

let failures = 0;
function check(name: string, run: () => void) {
  try {
    run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures++;
    console.error(`FAIL ${name}:`, error);
  }
}

check("a user prompt renders as one line behind ❯ without box padding", () => {
  const lines: string[] = new UserMessageComponent("fix the footer").render(80);
  assert.equal(lines.length, 1, "no padding rows around the prompt");
  assert.equal(stripVTControlCharacters(lines[0]!).trimEnd(), "❯ fix the footer");
  const long = render(new UserMessageComponent("word ".repeat(40)), 40);
  assert.ok(long[0]!.startsWith("❯ ") && long.length > 1, "a wrapped prompt keeps one marker");
});

check("hidden thinking shows how long each run took", () => {
  const message = assistant([
    thinking("plan"),
    text("First answer."),
    thinking("more"),
    thinking("still"),
    text("Second answer."),
  ]);
  feed(message, "thinking_start", 0, 1_000);
  feed(message, "thinking_end", 0, 15_000);
  feed(message, "thinking_start", 2, 20_000);
  feed(message, "thinking_end", 2, 50_000);
  feed(message, "thinking_start", 3, 50_000);
  feed(message, "thinking_end", 3, 95_000);
  assert.deepEqual(render(new AssistantMessageComponent(message, true)), [
    "✻ Thought for 14s",
    "● First answer.",
    "✻ Thought for 1m 15s",
    "● Second answer.",
  ]);
});

check("a resumed reply without timings says Thought", () => {
  const message = assistant([thinking("plan"), text("Answer.")]);
  assert.deepEqual(render(new AssistantMessageComponent(message, true)), [
    "✻ Thought",
    "● Answer.",
  ]);
});

check("streaming thinking says Thinking… until it ends", () => {
  const message = assistant([thinking("pla")]);
  const component = new AssistantMessageComponent(undefined, true);
  feed(message, "thinking_start", 0, 1_000);
  component.updateContent(message, true);
  assert.deepEqual(render(component), ["✻ Thinking…"]);
  feed(message, "thinking_end", 0, 4_000);
  message.content.push(text("Done."));
  component.updateContent(message, true);
  assert.deepEqual(render(component), ["✻ Thought for 3s", "● Done."]);
});

check("clicking the Thought line reveals the thinking", () => {
  const message = assistant([thinking("secret plan"), text("Answer.")]);
  const component = new AssistantMessageComponent(message, true);
  const region = component.contentContainer.children.find((c: any) => c instanceof MouseRegion);
  assert.ok(region, "Pi wraps hidden thinking in a MouseRegion");
  region.handleMouse({ type: "click", button: "left", x: 0, y: 0 });
  assert.deepEqual(render(component), ["  secret plan", "● Answer."]);
});

check("visible thinking is unchanged and replies keep the ● marker", () => {
  const message = assistant([thinking("visible plan"), text("word ".repeat(30))]);
  const lines = render(new AssistantMessageComponent(message, false), 40);
  assert.equal(lines[0]!.trim(), "visible plan");
  assert.ok(lines[1]!.startsWith("● word"), lines[1]);
  assert.ok(!lines.some((l) => l.includes("Thought")), "no Thought line when thinking shows");
});

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
