// How a call in a ticket's thread asks Chief in place of the person. For Chief's worker.
import { type Context, type Reference, until, withTicks } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import type { Asked } from "../questions/contract.ts";
import type { AskedInCall, Board, CallState, ChiefKind, Ticket } from "./contract.ts";
import { callKey } from "./standing.ts";

/** What a call that asked is given. The answer itself, with who gave it, has one way to the thread: Chief's message. */
export const ANSWER_FOLLOWS =
	"This was asked on your ticket. The answer, and who gave it, is in the message from Chief that follows. This result is " +
	"no answer and no approval.";

export type HeldBoard = Reference<typeof ChiefKind.contract>;
export type Asker = Pick<AskedInCall, "conversation" | "from" | "approval"> & {
	readonly call: string;
	/** What the person would have read before the questions. */
	readonly context?: string | undefined;
};

/** Asks, or asks again how it stands; the call may repeat it as often as it wakes. */
export const askInCall = (
	board: HeldBoard,
	{ id: taskId }: Pick<Ticket, "id">,
	{ questions }: Asked,
	{ context: rest, call, conversation, from, approval }: Asker,
	context: Context,
): Promise<CallState> =>
	chord(
		(ctx) =>
			withTicks(board, "use")!.askInCall(
				{
					taskId,
					call: callKey(conversation, call),
					conversation,
					...(from === undefined ? {} : { from }),
					...(approval === undefined ? {} : { approval }),
					questions: questions.map((each) => asQuestion(each, rest)),
				},
				ctx,
			),
		context,
	);

function asQuestion(
	{ question, options, multiSelect }: Asked["questions"][number],
	rest: string | undefined,
): AskedInCall["questions"][number] {
	const recommended = options?.find((each) => each.recommended)?.label;
	const detail = [
		rest,
		...(options ?? []).map(({ label, preview }) => (preview === undefined ? undefined : `${label}:\n${preview}`)),
		multiSelect === true ? "Several of these can hold at once: name them in words." : undefined,
	].filter(Boolean);
	return {
		question,
		...(detail.length === 0 ? {} : { questionDetail: detail.join("\n\n") }),
		...(options === undefined
			? {}
			: {
					options: options.map(({ label, description }) => ({
						label,
						...(description === undefined ? {} : { detail: description }),
					})),
				}),
		...(recommended === undefined ? {} : { recommendedOption: recommended }),
	};
}

/** Asks and waits here, for a caller that can't park, until the conversation has all the answers. */
export async function askedInCall(
	board: HeldBoard,
	ticket: Pick<Ticket, "id">,
	asked: Asked,
	asker: Asker,
	context: Context,
): Promise<string> {
	const { sessionBoard } = withTicks(board, "read")!;
	const call = callKey(asker.conversation, asker.call);
	const stands = ({ tasks }: Board) =>
		tasks[ticket.id] &&
		JSON.stringify([tasks[ticket.id]!.questions.filter((each) => each.call === call), tasks[ticket.id]!.mail.length]);
	for (;;) {
		const before = stands(sessionBoard.value!);
		if ((await askInCall(board, ticket, asked, asker, context)) === "told") return ANSWER_FOLLOWS;
		await until(sessionBoard, (now) => stands(now!) !== before, context);
	}
}
