import {
  Editor,
  type EditorTheme,
  Key,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  type Component,
  type Focusable,
  type OverlayHandle,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";

type AskUserTheme = {
  fg(color: string, value: string): string;
  bg(color: string, value: string): string;
  bold(value: string): string;
};
import {
  MAX_FIELD_LENGTH,
  SKIP_LABEL,
  TYPE_SOMETHING_LABEL,
  type AskQuestion,
  type AskQuestionAnswer,
  type AskQuestionnaire,
  type QuestionnaireRunResult,
} from "./ask-user-types.js";
import { shouldShowQuestionnaireReview } from "./ask-user-review.js";

/** Render and run the bottom-anchored ask-user questionnaire overlay. */
export async function runTuiQuestionnaire(
  ui: ExtensionUIContext,
  questionnaire: AskQuestionnaire,
  collapseKey: string | "off",
): Promise<QuestionnaireRunResult | undefined> {
  let removeInputListener: (() => void) | undefined;
  let component: AskQuestionnaireOverlay | undefined;
  let overlayHandle: OverlayHandle | undefined;

  try {
    return await ui.custom<QuestionnaireRunResult | undefined>(
      (tui, theme, _keybindings, done) => {
        component = new AskQuestionnaireOverlay(
          tui,
          theme,
          questionnaire,
          done,
          collapseKey,
          () => {
            if (!overlayHandle || collapseKey === "off") return;
            overlayHandle.setHidden(true);
            ui.notify(`Questionnaire hidden — press ${collapseKey} to reopen`, "info");
          },
          ui.notify,
        );
        return component;
      },
      {
        overlay: true,
        overlayOptions: {
          anchor: "bottom-center",
          width: "100%",
          maxHeight: `${OVERLAY_MAX_HEIGHT * 100}%`,
          margin: { left: 0, right: 0, bottom: OVERLAY_MARGIN_BOTTOM },
        },
        onHandle: (handle) => {
          overlayHandle = handle;
          if (collapseKey === "off" || typeof ui.onTerminalInput !== "function") return;
          removeInputListener = ui.onTerminalInput((data) => {
            if (!overlayHandle || !component) return undefined;
            if (!overlayHandle.isHidden() && !overlayHandle.isFocused()) return undefined;
            if (!matchesKey(data, collapseKey as Parameters<typeof matchesKey>[1]))
              return undefined;
            if (isKeyRelease(data) || isKeyRepeat(data)) return { consume: true };
            overlayHandle.setHidden(!overlayHandle.isHidden());
            if (overlayHandle.isHidden()) {
              ui.notify(`Questionnaire hidden — press ${collapseKey} to reopen`, "info");
            }
            return { consume: true };
          });
        },
      },
    );
  } finally {
    removeInputListener?.();
  }
}

class AskQuestionnaireOverlay implements Component, Focusable {
  private currentTab = 0;
  private selectedIndex = 0;
  private editing = false;
  private readonly answers = new Map<string, AskQuestionAnswer>();
  private multiSelection = new Set<string>();
  private cachedLines: string[] | undefined;
  private cachedWidth = 0;
  private cachedMaxHeight = 0;
  private readonly editor: Editor;
  private focusedValue = false;

  constructor(
    private readonly tui: { requestRender(): void; terminal?: { rows: number } },
    private readonly theme: AskUserTheme,
    private readonly questionnaire: AskQuestionnaire,
    private readonly done: (result: QuestionnaireRunResult) => void,
    private readonly collapseKey: string | "off",
    private readonly onCollapse: () => void,
    private readonly notify: (message: string, type?: "info" | "warning" | "error") => void,
  ) {
    const editorTheme: EditorTheme = {
      borderColor: (value) => theme.fg("accent", value),
      selectList: {
        selectedPrefix: (value) => theme.fg("accent", value),
        selectedText: (value) => theme.fg("accent", value),
        description: (value) => theme.fg("muted", value),
        scrollInfo: (value) => theme.fg("dim", value),
        noMatch: (value) => theme.fg("warning", value),
      },
    };
    this.editor = new Editor(tui as never, editorTheme);
    this.editor.onSubmit = (value) => this.submitCustomAnswer(value);
  }

  get focused(): boolean {
    return this.focusedValue;
  }

  set focused(value: boolean) {
    this.focusedValue = value;
    this.editor.focused = value && this.editing;
  }

  render(width: number): string[] {
    const renderWidth = Math.max(1, width);
    const maxHeight = this.maxHeight();
    if (this.cachedLines && this.cachedWidth === renderWidth && this.cachedMaxHeight === maxHeight)
      return this.cachedLines;
    const lines = this.fitToHeight(renderWidth, maxHeight);
    this.cachedLines = lines;
    this.cachedWidth = renderWidth;
    this.cachedMaxHeight = maxHeight;
    return lines;
  }

  /** Pi cuts overlay rows past maxHeight, so shrink the context, then option descriptions, first. */
  private fitToHeight(renderWidth: number, maxHeight: number): string[] {
    const full = this.composeLines(renderWidth, Infinity, false);
    if (full.length <= maxHeight) return full;
    const roomy = maxHeight - this.composeLines(renderWidth, 0, false).length;
    if (this.questionnaire.context && roomy >= MIN_CONTEXT_LINES)
      return this.composeLines(renderWidth, roomy, false);
    const compactRoom = maxHeight - this.composeLines(renderWidth, 0, true).length;
    return this.composeLines(renderWidth, compactRoom, true);
  }

  private maxHeight(): number {
    const rows = this.tui.terminal?.rows;
    if (!rows) return Infinity;
    return Math.max(
      1,
      Math.min(Math.floor(rows * OVERLAY_MAX_HEIGHT), rows - OVERLAY_MARGIN_BOTTOM),
    );
  }

  private composeLines(renderWidth: number, contextLimit: number, compact: boolean): string[] {
    const lines: string[] = [];
    const currentQuestion = this.currentQuestion();
    const options = currentQuestion ? this.displayOptions(currentQuestion) : [];

    const addPrefixed = prefixedWriter(lines, renderWidth);

    this.renderHeader(lines, renderWidth);
    this.renderContext(lines, renderWidth, contextLimit);
    this.renderTabs(lines, addPrefixed);

    if (this.isReviewTab()) {
      this.renderReview(lines, addPrefixed);
    } else if (currentQuestion) {
      addPrefixed("  ", this.theme.fg("accent", this.theme.bold(currentQuestion.header)));
      addPrefixed("  ", this.theme.fg("text", currentQuestion.question));
      if (currentQuestion.description)
        addPrefixed("  ", this.theme.fg("muted", currentQuestion.description));
      if (!compact) lines.push("");
      if (this.editing) {
        addPrefixed("  ", this.theme.fg("muted", "Your answer"));
        for (const line of this.editor.render(Math.max(1, renderWidth - 4)))
          lines.push(`  ${line}`);
        lines.push("");
        addPrefixed("  ", this.theme.fg("dim", "Enter save · Esc back"));
      } else if (currentQuestion.options.some((option) => option.preview)) {
        this.renderOptionsWithPreview(lines, options, renderWidth, compact);
      } else {
        this.renderOptions(lines, options, addPrefixed, compact);
      }
    }

    if (!compact) lines.push("");
    if (!this.editing) {
      const help = this.isReviewTab()
        ? "Tab/←→ navigate · Enter submit · Esc cancel"
        : currentQuestion?.multiSelect
          ? "↑↓ select · Space toggle · Enter continue · Tab next · Esc cancel"
          : "↑↓ select · Enter choose · Tab next · Esc cancel";
      addPrefixed("  ", this.theme.fg("dim", help));
    }
    lines.push(this.theme.fg("accent", "─".repeat(renderWidth)));
    return lines;
  }

  private renderContext(lines: string[], renderWidth: number, limit: number): void {
    const context = this.questionnaire.context;
    if (!context || limit < 1) return;
    if (limit < MIN_CONTEXT_LINES) {
      const oneLine = context.replace(/\s+/g, " ");
      lines.push(this.theme.fg("muted", truncateToWidth(`  ${oneLine}`, renderWidth, "…")));
      return;
    }
    const wrapped: string[] = [];
    const addPrefixed = prefixedWriter(wrapped, renderWidth);
    for (const paragraph of context.split("\n"))
      addPrefixed("  ", this.theme.fg("text", paragraph));
    const textRoom = limit - 1;
    if (wrapped.length <= textRoom) {
      lines.push(...wrapped, "");
      return;
    }
    const hint =
      this.collapseKey === "off"
        ? "… the full context is in the chat above this form"
        : `… the full context is in the chat; press ${this.collapseKey} to hide this form`;
    lines.push(...wrapped.slice(0, textRoom - 1));
    lines.push(this.theme.fg("dim", truncateToWidth(`  ${hint}`, renderWidth, "…")));
    lines.push("");
  }

  invalidate(): void {
    this.cachedLines = undefined;
  }

  handleInput(data: string): void {
    if (this.handleCollapseInput(data)) return;

    if (this.editing) {
      if (matchesKey(data, Key.escape)) {
        this.editing = false;
        this.editor.setText("");
        this.editor.focused = false;
        this.refresh();
        return;
      }
      this.editor.handleInput(data);
      this.refresh();
      return;
    }

    if (this.isReviewTab()) {
      if (matchesKey(data, Key.enter) && this.allAnswered()) {
        this.done({ answers: [...this.answers.values()], cancelled: false });
        return;
      }
      if (this.navigationInput(data)) return;
      if (matchesKey(data, Key.escape)) this.done({ answers: [], cancelled: true });
      return;
    }

    const question = this.currentQuestion();
    if (!question) return;
    if (this.navigationInput(data)) return;
    const options = this.displayOptions(question);
    if (matchesKey(data, Key.up)) {
      this.selectedIndex = Math.max(0, this.selectedIndex - 1);
      this.refresh();
      return;
    }
    if (matchesKey(data, Key.down)) {
      this.selectedIndex = Math.min(options.length - 1, this.selectedIndex + 1);
      this.refresh();
      return;
    }
    if (question.multiSelect && matchesKey(data, Key.space)) {
      const selected = options[this.selectedIndex];
      if (selected?.kind === "option") {
        if (this.multiSelection.has(selected.label)) this.multiSelection.delete(selected.label);
        else this.multiSelection.add(selected.label);
        this.refresh();
      }
      return;
    }
    if (matchesKey(data, Key.enter)) {
      this.chooseOption(question, options[this.selectedIndex]);
      return;
    }
    if (matchesKey(data, Key.escape)) this.done({ answers: [], cancelled: true });
  }

  private handleCollapseInput(data: string): boolean {
    if (this.collapseKey === "off") return false;
    if (!matchesKey(data, this.collapseKey as Parameters<typeof matchesKey>[1])) return false;
    if (!isKeyRelease(data) && !isKeyRepeat(data)) this.onCollapse();
    return true;
  }

  private chooseOption(question: AskQuestion, option: DisplayOption | undefined): void {
    if (!option) return;
    if (question.freeformOnly && option.kind === "option") {
      if (this.selectedIndex === 0) {
        this.editing = true;
        this.editor.setText("");
        this.editor.focused = this.focusedValue;
        this.refresh();
      } else {
        this.saveAnswer({
          questionId: question.id,
          question: question.question,
          kind: "skipped",
          answer: null,
        });
      }
      return;
    }
    if (option.kind === "custom") {
      this.editing = true;
      this.editor.setText("");
      this.editor.focused = this.focusedValue;
      this.refresh();
      return;
    }
    if (option.kind === "skipped") {
      this.saveAnswer({
        questionId: question.id,
        question: question.question,
        kind: "skipped",
        answer: null,
      });
      return;
    }
    if (question.multiSelect) {
      this.saveAnswer({
        questionId: question.id,
        question: question.question,
        kind: "multi",
        answer: null,
        selected: [...this.multiSelection],
      });
      return;
    }
    this.saveAnswer({
      questionId: question.id,
      question: question.question,
      kind: "option",
      answer: option.label,
    });
  }

  private submitCustomAnswer(value: string): void {
    const question = this.currentQuestion();
    const answer = value.trim();
    if (!question || !this.editing || answer.length === 0) return;
    if (answer.length > MAX_FIELD_LENGTH) {
      this.notify(`Freeform answers must be at most ${MAX_FIELD_LENGTH} characters.`, "warning");
      return;
    }
    this.editing = false;
    this.editor.focused = false;
    this.saveAnswer({
      questionId: question.id,
      question: question.question,
      kind: "custom",
      answer,
    });
  }

  private saveAnswer(answer: AskQuestionAnswer): void {
    this.answers.set(answer.questionId, answer);
    this.multiSelection.clear();
    this.editing = false;
    this.editor.focused = false;
    if (!shouldShowQuestionnaireReview(this.questionnaire)) {
      this.done({ answers: [...this.answers.values()], cancelled: false });
      return;
    }
    if (this.currentTab < this.questionnaire.questions.length - 1) {
      this.currentTab++;
      this.selectedIndex = 0;
      this.loadQuestionSelection();
    } else {
      this.currentTab = this.questionnaire.questions.length;
    }
    this.refresh();
  }

  private navigationInput(data: string): boolean {
    if (!shouldShowQuestionnaireReview(this.questionnaire)) return false;
    if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
      this.moveTab(1);
      return true;
    }
    if (matchesKey(data, Key.shift("tab")) || matchesKey(data, Key.left)) {
      this.moveTab(-1);
      return true;
    }
    return false;
  }

  private moveTab(delta: number): void {
    const tabCount = this.questionnaire.questions.length + 1;
    this.currentTab = (this.currentTab + delta + tabCount) % tabCount;
    this.editing = false;
    this.editor.focused = false;
    this.selectedIndex = 0;
    this.loadQuestionSelection();
    this.refresh();
  }

  private loadQuestionSelection(): void {
    const question = this.currentQuestion();
    this.multiSelection = new Set(this.answers.get(question?.id ?? "")?.selected ?? []);
    const existing = question ? this.answers.get(question.id) : undefined;
    if (!question || !existing) {
      this.selectedIndex = 0;
      return;
    }
    if (existing.kind === "skipped") this.selectedIndex = question.options.length + 1;
    else if (existing.kind === "custom") this.selectedIndex = question.options.length;
    else
      this.selectedIndex = Math.max(
        0,
        question.options.findIndex((option) => option.label === existing.answer),
      );
  }

  private currentQuestion(): AskQuestion | undefined {
    return this.questionnaire.questions[this.currentTab];
  }

  private isReviewTab(): boolean {
    return (
      shouldShowQuestionnaireReview(this.questionnaire) &&
      this.currentTab === this.questionnaire.questions.length
    );
  }

  private allAnswered(): boolean {
    return this.questionnaire.questions.every((question) => this.answers.has(question.id));
  }

  private displayOptions(question: AskQuestion): DisplayOption[] {
    return [
      ...question.options.map((option) => ({
        kind: "option" as const,
        label: option.label,
        description: option.description,
        preview: option.preview,
      })),
      {
        kind: "custom" as const,
        label: TYPE_SOMETHING_LABEL,
        description: "Type a freeform answer instead of choosing an option.",
      },
      {
        kind: "skipped" as const,
        label: SKIP_LABEL,
        description: "Explicitly leave this question unanswered.",
      },
    ];
  }

  private renderHeader(lines: string[], renderWidth: number): void {
    const total = this.questionnaire.questions.length;
    const leftText = ` Ask user · ${this.answers.size}/${total} answered`;
    const rightText = this.collapseKey === "off" ? "" : `[${this.collapseKey} hide] `;
    const requiredWidth = visibleWidth(leftText) + visibleWidth(rightText) + 1;

    if (rightText && requiredWidth <= renderWidth) {
      const gap = " ".repeat(renderWidth - visibleWidth(leftText) - visibleWidth(rightText));
      lines.push(
        `${this.theme.fg("accent", this.theme.bold(leftText))}${gap}${this.theme.fg("dim", rightText)}`,
      );
    } else {
      lines.push(
        ...wrapTextWithAnsi(this.theme.fg("accent", this.theme.bold(leftText)), renderWidth),
      );
    }
    lines.push(this.theme.fg("accent", "─".repeat(renderWidth)));
  }

  private renderTabs(lines: string[], addPrefixed: (prefix: string, text: string) => void): void {
    if (!shouldShowQuestionnaireReview(this.questionnaire)) return;
    const tabs = this.questionnaire.questions.map((question, index) => {
      const answered = this.answers.has(question.id);
      const label = ` ${index + 1} ${question.header}${answered ? " ✓" : ""} `;
      return index === this.currentTab
        ? this.theme.bg("selectedBg", this.theme.fg("text", label))
        : this.theme.fg(answered ? "success" : "muted", label);
    });
    const reviewLabel = ` Review${this.allAnswered() ? " ✓" : ""} `;
    const review = this.isReviewTab()
      ? this.theme.bg("selectedBg", this.theme.fg("text", reviewLabel))
      : this.theme.fg(this.allAnswered() ? "success" : "dim", reviewLabel);
    addPrefixed("  ", `${tabs.join(" ")} ${review}`);
    lines.push("");
  }

  private renderOptions(
    lines: string[],
    options: DisplayOption[],
    addPrefixed: (prefix: string, text: string) => void,
    compact: boolean,
  ): void {
    const question = this.currentQuestion();
    for (let index = 0; index < options.length; index++) {
      const option = options[index];
      const active = index === this.selectedIndex;
      const checked =
        question?.multiSelect && option.kind === "option" && this.multiSelection.has(option.label);
      const marker =
        question?.multiSelect && option.kind === "option"
          ? checked
            ? "[x]"
            : "[ ]"
          : active
            ? "›"
            : " ";
      const labelText = `${marker} ${index + 1}. ${option.label}`;
      const color =
        option.kind === "skipped" ? "warning" : option.kind === "custom" ? "muted" : "text";
      const label = active
        ? this.theme.bg("selectedBg", this.theme.fg("text", ` ${labelText} `))
        : this.theme.fg(color, labelText);
      addPrefixed("  ", label);
      if (compact && !active) continue;
      addPrefixed(
        "     ",
        this.theme.fg(option.kind === "option" ? "muted" : "dim", option.description),
      );
    }
  }

  private renderOptionsWithPreview(
    lines: string[],
    options: DisplayOption[],
    renderWidth: number,
    compact: boolean,
  ): void {
    const selected = options[this.selectedIndex];
    const sideBySide = renderWidth >= PREVIEW_SIDE_BY_SIDE_MIN_WIDTH;
    const listWidth = sideBySide
      ? Math.min(PREVIEW_LIST_MAX_WIDTH, Math.floor(renderWidth * 0.4))
      : renderWidth;
    const listLines: string[] = [];
    this.renderOptions(listLines, options, prefixedWriter(listLines, listWidth), compact);
    if (!sideBySide) {
      lines.push(...listLines, "");
      for (const line of this.renderPreviewBox(selected, renderWidth - 2)) lines.push(`  ${line}`);
      return;
    }
    const boxWidth = renderWidth - listWidth - 2;
    const box = this.renderPreviewBox(selected, boxWidth);
    for (let index = 0; index < Math.max(listLines.length, box.length); index++) {
      const left = truncateToWidth(listLines[index] ?? "", listWidth, "", true);
      lines.push(`${left}  ${box[index] ?? ""}`);
    }
  }

  private renderPreviewBox(option: DisplayOption | undefined, width: number): string[] {
    const border = (value: string) => this.theme.fg("borderMuted", value);
    const innerWidth = Math.max(1, width - 4);
    const title = truncateToWidth(` ${option?.label ?? "Preview"} `, Math.max(1, width - 5), "…");
    const top = `${border("┌─")}${this.theme.fg("accent", title)}${border("─".repeat(Math.max(0, width - 3 - visibleWidth(title))) + "┐")}`;
    const body = option?.preview
      ? previewLines(option.preview)
      : [this.theme.fg("dim", "No preview for this option.")];
    const shown = body.slice(0, PREVIEW_MAX_LINES);
    if (body.length > shown.length)
      shown.push(this.theme.fg("dim", `… ${body.length - shown.length} more lines`));
    const rows = shown.map(
      (line) => `${border("│")} ${truncateToWidth(line, innerWidth, "…", true)} ${border("│")}`,
    );
    return [top, ...rows, border(`└${"─".repeat(Math.max(0, width - 2))}┘`)];
  }

  private renderReview(lines: string[], addPrefixed: (prefix: string, text: string) => void): void {
    addPrefixed("  ", this.theme.fg("accent", this.theme.bold("Review your answers")));
    lines.push("");
    for (const question of this.questionnaire.questions) {
      const answer = this.answers.get(question.id);
      const summary = answer ? formatAnswer(answer) : "Not answered";
      const color = answer ? (answer.kind === "skipped" ? "warning" : "success") : "warning";
      addPrefixed(
        "  ",
        `${this.theme.fg("muted", `${question.header}:`)} ${this.theme.fg(color, summary)}`,
      );
    }
    lines.push("");
    addPrefixed(
      "  ",
      this.theme.fg(
        this.allAnswered() ? "success" : "warning",
        this.allAnswered() ? "Enter to submit" : "Answer or skip every question before submitting",
      ),
    );
  }

  private refresh(): void {
    this.cachedLines = undefined;
    this.tui.requestRender();
  }
}

type DisplayOption = {
  kind: "option" | "custom" | "skipped";
  label: string;
  description: string;
  preview?: string;
};

const OVERLAY_MAX_HEIGHT = 0.7;
const OVERLAY_MARGIN_BOTTOM = 1;
const MIN_CONTEXT_LINES = 3;
const PREVIEW_SIDE_BY_SIDE_MIN_WIDTH = 90;
const PREVIEW_LIST_MAX_WIDTH = 48;
const PREVIEW_MAX_LINES = 24;

function prefixedWriter(lines: string[], width: number) {
  return (prefix: string, text: string) => {
    const prefixWidth = visibleWidth(prefix);
    if (prefixWidth >= width) {
      lines.push(...wrapTextWithAnsi(`${prefix}${text}`, width));
      return;
    }
    const wrapped = wrapTextWithAnsi(text, width - prefixWidth);
    const continuation = " ".repeat(prefixWidth);
    for (let index = 0; index < wrapped.length; index++)
      lines.push(`${index === 0 ? prefix : continuation}${wrapped[index]}`);
  };
}

// Lines are truncated rather than wrapped so diagrams and code keep their alignment.
function previewLines(preview: string): string[] {
  const lines = preview.replace(/\t/g, "    ").replace(/\s+$/, "").split("\n");
  while (lines.length > 0 && lines[0].trim() === "") lines.shift();
  if (lines.length >= 2 && /^\s*```/.test(lines[0]) && /^\s*```\s*$/.test(lines.at(-1)!))
    return lines.slice(1, -1);
  return lines;
}

function formatAnswer(answer: AskQuestionAnswer): string {
  if (answer.kind === "skipped") return "Skipped explicitly";
  if (answer.kind === "multi")
    return answer.selected?.length ? answer.selected.join(", ") : "No options selected";
  return answer.answer ?? "";
}
