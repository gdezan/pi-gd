import assert from "node:assert/strict";
import test from "node:test";
import { runRpcQuestionnaire } from "../ask-user-dialog.ts";

const question = {
  id: "choice",
  header: "Choice",
  question: "Which choice?",
  multiSelect: false,
  options: [
    { label: "A", description: "First." },
    { label: "B", description: "Second." },
  ],
};

test("RPC dialogs support authored options, Type something, and Skip", async () => {
  const selections = ["1. A — First."];
  const result = await runRpcQuestionnaire(
    {
      select: async () => selections.shift(),
      input: async () => undefined,
    },
    { questions: [question] },
  );
  assert.equal(result.cancelled, false);
  assert.equal(result.answers[0].answer, "A");
});

// Mirrors piAskUserSingleSelectQuestion in T3 Code's Pi adapter (resources/server.asar).
type T3Args = {
  header: string;
  question: string;
  options: { label: string; description: string; preview?: string }[];
};

function t3RecognizedCustomPrefix(title: string, rows: string[], args: T3Args) {
  const optionRows = args.options.map(
    (option, index) => `${index + 1}. ${option.label} — ${option.description}`,
  );
  const prefix = `[${args.header}] `;
  const previews = args.options.flatMap((option, index) =>
    option.preview
      ? [`--- ${index + 1}. ${option.label} preview ---\n${option.preview.slice(0, 600)}`]
      : [],
  );
  const previewBlock = previews.length > 0 ? `\n\n${previews.join("\n\n")}` : "";
  if (rows.length !== args.options.length + 1) return undefined;
  if (title !== `${prefix}${args.question}${previewBlock}`) return undefined;
  if (!optionRows.every((row, index) => rows[index] === row)) return undefined;
  return {
    sentinel: rows.at(-1),
    prefix: `${prefix}${args.question}\n\n${optionRows.join("\n")}\n\n`,
  };
}

test("RPC single-select uses the format T3 Code turns into a native question card", async () => {
  const t3Answer = "Use option C instead";
  const result = await runRpcQuestionnaire(
    {
      select: async (title, rows) => {
        const route = t3RecognizedCustomPrefix(title, rows, question);
        assert.ok(route, "T3 Code would not recognize this select");
        return route.sentinel;
      },
      input: async (title, placeholder) => {
        const route = t3RecognizedCustomPrefix(
          "[Choice] Which choice?",
          ["1. A — First.", "2. B — Second.", ""],
          question,
        );
        assert.ok(title.startsWith(route!.prefix), "T3 Code would not auto-answer this input");
        assert.equal(placeholder, "");
        return t3Answer;
      },
    },
    { questions: [question] },
  );
  assert.equal(result.cancelled, false);
  assert.equal(result.answers[0].kind, "custom");
  assert.equal(result.answers[0].answer, t3Answer);
});

test("RPC option previews stay in the format T3 Code recognizes", async () => {
  const withPreview = {
    ...question,
    options: [
      { label: "A", description: "First.", preview: "  ┌──┐\n  │A │\n  └──┘\n" },
      { label: "B", description: "Second.", preview: "x".repeat(900) },
    ],
  };
  const result = await runRpcQuestionnaire(
    {
      select: async (title, rows) => {
        assert.ok(
          t3RecognizedCustomPrefix(title, rows, withPreview),
          "T3 Code would not recognize this select",
        );
        return rows[0];
      },
      input: async () => undefined,
    },
    { questions: [withPreview] },
  );
  assert.equal(result.answers[0].answer, "A");
});

test("RPC single-select treats an unrecognized reply as a typed answer, not a cancel", async () => {
  const typed = await runRpcQuestionnaire(
    { select: async () => "2 apples, please", input: async () => undefined },
    { questions: [question] },
  );
  assert.equal(typed.cancelled, false);
  assert.equal(typed.answers[0].kind, "custom");
  assert.equal(typed.answers[0].answer, "2 apples, please");

  const skipped = await runRpcQuestionnaire(
    { select: async () => "skip", input: async () => undefined },
    { questions: [question] },
  );
  assert.equal(skipped.answers[0].kind, "skipped");
});

test("RPC freeform fallback opens the editor instead of returning its display label", async () => {
  const result = await runRpcQuestionnaire(
    {
      select: async () =>
        "1. Write an answer — Choose this to type the response you want Pi to send.",
      input: async () => "The answer I want to send",
    },
    {
      questions: [
        {
          ...question,
          freeformOnly: true,
          options: [
            {
              label: "Write an answer",
              description: "Choose this to type the response you want Pi to send.",
            },
            { label: "Do not answer", description: "Skip this message." },
          ],
        },
      ],
    },
  );
  assert.equal(result.cancelled, false);
  assert.equal(result.answers[0].kind, "custom");
  assert.equal(result.answers[0].answer, "The answer I want to send");
});

test("RPC multi-select accepts numbers and custom text", async () => {
  const multi = { ...question, multiSelect: true };
  const selected = await runRpcQuestionnaire(
    { select: async () => undefined, input: async () => "1, 2" },
    { questions: [multi] },
  );
  assert.deepEqual(selected.answers[0].selected, ["A", "B"]);

  const custom = await runRpcQuestionnaire(
    { select: async () => undefined, input: async () => "freeform response" },
    { questions: [multi] },
  );
  assert.equal(custom.answers[0].kind, "custom");
  assert.equal(custom.answers[0].answer, "freeform response");
});
