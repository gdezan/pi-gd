import {
  MAX_FIELD_LENGTH,
  SKIP_LABEL,
  TYPE_SOMETHING_LABEL,
  type AskQuestion,
  type AskQuestionAnswer,
  type AskQuestionnaire,
  type QuestionnaireRunResult,
} from "./ask-user-types.ts";

export type DialogUI = {
  select(title: string, options: string[]): Promise<string | undefined>;
  input(title: string, placeholder?: string): Promise<string | undefined>;
  notify?(message: string, type?: "info" | "warning" | "error"): void;
};

/** T3 Code shows at most this many characters of each option preview. */
const RPC_PREVIEW_LENGTH = 600;

/** Return whether an RPC host exposes the native select/input dialog primitives. */
export function hasAskUserDialogUI(ui: unknown): ui is DialogUI {
  const value = ui as Partial<DialogUI> | undefined;
  return typeof value?.select === "function" && typeof value?.input === "function";
}

/**
 * Walk a questionnaire through Pi's native RPC dialogs. Escape cancels everything.
 *
 * The single-select wire format matches `@juicesharp/rpiv-ask-user-question`, which T3 Code
 * recognizes: a `[header] question` title, one `N. label — description` row per option, and one
 * trailing sentinel row. Custom answers follow up with an input whose title starts with the
 * question, a blank line, the option rows, and a blank line, and whose placeholder is empty; T3
 * answers that input itself with the text the user typed. Option previews are appended to the
 * select title as `--- N. label preview ---` blocks, because the title is the only place RPC clients
 * show them. Question descriptions go out as a notification first, since T3 requires the title to
 * contain only the question and previews.
 */
export async function runRpcQuestionnaire(
  ui: DialogUI,
  questionnaire: AskQuestionnaire,
): Promise<QuestionnaireRunResult> {
  const answers: AskQuestionAnswer[] = [];
  if (questionnaire.context) ui.notify?.(questionnaire.context, "info");
  for (const question of questionnaire.questions) {
    const answer = question.multiSelect
      ? await askRpcMultiSelect(ui, question)
      : await askRpcSingleSelect(ui, question);
    if (!answer) return { answers: [], cancelled: true };
    answers.push(answer);
  }
  return { answers, cancelled: false };
}

async function askRpcSingleSelect(
  ui: DialogUI,
  question: AskQuestion,
): Promise<AskQuestionAnswer | undefined> {
  const optionRows = question.options.map(optionRow);
  const customRow = `${TYPE_SOMETHING_LABEL} (or type "${SKIP_LABEL}" to skip)`;
  if (question.description) ui.notify?.(`[${question.header}] ${question.description}`, "info");
  const selected = await ui.select(`${questionTitle(question)}${previewBlock(question)}`, [
    ...optionRows,
    customRow,
  ]);
  if (selected === undefined) return undefined;
  const index = optionRows.indexOf(selected);
  if (index === -1) {
    if (selected === customRow) return askRpcCustomAnswer(ui, question, optionRows);
    return typedAnswer(question, selected) ?? askRpcCustomAnswer(ui, question, optionRows);
  }
  if (question.freeformOnly)
    return index === 0 ? askRpcCustomAnswer(ui, question, optionRows) : skippedAnswer(question);
  return {
    questionId: question.id,
    question: question.question,
    kind: "option",
    answer: question.options[index].label,
  };
}

async function askRpcMultiSelect(
  ui: DialogUI,
  question: AskQuestion,
): Promise<AskQuestionAnswer | undefined> {
  const optionRows = question.options.map(optionRow);
  const typed = await ui.input(
    `${questionTitle(question)}${question.description ? `\n\n${question.description}` : ""}\n\n${optionRows.join("\n")}\n\nType the numbers of every choice you want, separated by commas (for example 1,3). You can also type your own answer, or "${SKIP_LABEL}".`,
    "",
  );
  if (typed === undefined) return undefined;
  const value = typed.trim();
  const tokens = value.split(/[\s,]+/).filter(Boolean);
  const indices = tokens.map((token) => parseOptionNumber(token, question.options.length));
  if (tokens.length === 0 || indices.some((index) => index === null))
    return typedAnswer(question, value) ?? askRpcCustomAnswer(ui, question, optionRows);
  const selected = [...new Set(indices.map((index) => question.options[index as number].label))];
  return {
    questionId: question.id,
    question: question.question,
    kind: "multi",
    answer: null,
    selected,
  };
}

async function askRpcCustomAnswer(
  ui: DialogUI,
  question: AskQuestion,
  optionRows: string[],
): Promise<AskQuestionAnswer | undefined> {
  const prefix = `${questionTitle(question)}\n\n${optionRows.join("\n")}\n\n`;
  let title = `${prefix}Type your answer.`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const typed = await ui.input(title, "");
    if (typed === undefined || typed.trim().length === 0) return undefined;
    const answer = typedAnswer(question, typed);
    if (answer) return answer;
    title = `${prefix}That answer is too long. Use at most ${MAX_FIELD_LENGTH} characters.`;
  }
  return undefined;
}

function typedAnswer(question: AskQuestion, typed: string): AskQuestionAnswer | undefined {
  const answer = typed.trim();
  if (answer.length === 0 || answer.toLowerCase() === SKIP_LABEL.toLowerCase())
    return skippedAnswer(question);
  if (answer.length > MAX_FIELD_LENGTH) return undefined;
  return { questionId: question.id, question: question.question, kind: "custom", answer };
}

function skippedAnswer(question: AskQuestion): AskQuestionAnswer {
  return {
    questionId: question.id,
    question: question.question,
    kind: "skipped",
    answer: null,
  };
}

function questionTitle(question: AskQuestion): string {
  return `[${question.header}] ${question.question}`;
}

function previewBlock(question: AskQuestion): string {
  const blocks = question.options.flatMap((option, index) =>
    option.preview
      ? [
          `--- ${index + 1}. ${option.label} preview ---\n${option.preview.slice(0, RPC_PREVIEW_LENGTH)}`,
        ]
      : [],
  );
  return blocks.length > 0 ? `\n\n${blocks.join("\n\n")}` : "";
}

function optionRow(option: { label: string; description: string }, index: number): string {
  return `${index + 1}. ${option.label} — ${option.description}`;
}

function parseOptionNumber(token: string, count: number): number | null {
  if (!/^\d+$/.test(token)) return null;
  const index = Number(token) - 1;
  return index >= 0 && index < count ? index : null;
}
