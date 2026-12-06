import { Type } from "typebox";

/** Broad structural schema for ask_user_question; semantic limits are checked in execute(). */
export const AskOptionSchema = Type.Object({
  label: Type.String({ description: "Display label for the option" }),
  description: Type.String({ description: "What this option means and its trade-offs" }),
  preview: Type.Optional(
    Type.String({
      description:
        "Optional monospace preview shown while this option is highlighted: an ASCII diagram, UI mockup, code snippet, or config example. Single-select questions only.",
    }),
  ),
});

export const AskQuestionSchema = Type.Object({
  id: Type.Optional(Type.String({ description: "Stable question ID; generated when omitted" })),
  question: Type.String({ description: "The complete question to ask the user" }),
  header: Type.String({ description: "Short label shown in the question tabs" }),
  description: Type.Optional(
    Type.String({
      description:
        "Optional helper text shown under the question, such as the finding or constraint the answer depends on",
    }),
  ),
  options: Type.Array(AskOptionSchema, { description: "Two to four authored choices" }),
  multiSelect: Type.Optional(
    Type.Boolean({ description: "Allow selecting multiple authored choices" }),
  ),
});

export const AskUserQuestionParamsSchema = Type.Object({
  context: Type.Optional(
    Type.String({
      description:
        "The findings, recommendation, and trade-offs the user needs to answer, shown above the questions. Required when your message has no visible text before this call; text in your thinking does not count.",
    }),
  ),
  questions: Type.Array(AskQuestionSchema, { description: "One to eight questions" }),
});
