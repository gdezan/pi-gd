// The board of a project where several sessions could be Chief, as the one Chief the project has now.
import {
	arr,
	bool,
	EpochMs,
	int,
	map,
	nul,
	obj,
	oneOf,
	opt,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { Board, OwnRules, Ticket } from "./contract.ts";

// Pi Roam reads a stored value only with the schema it was written with. So nothing below ever changes, and it takes
// no schema from `contract.ts` or from Pi Roam's own contracts, which do.
const Model = obj({
	provider: str<ModelChoice["provider"]>({ max: 200 }),
	model: str<ModelChoice["model"]>({ max: 200 }),
	thinking: oneOf("off", "minimal", "low", "medium", "high", "xhigh", "max"),
});

const WorkState = oneOf("queued", "launching", "working", "needs_you", "ready", "resolved", "failed", "cancelled");

export const Report = obj({
	attemptId: str(),
	status: oneOf("done", "blocked", "needs_decision", "failed"),
	outcome: str(),
	evidence: opt(str()),
	notVerified: opt(str()),
	followUps: opt(arr(str())),
	question: opt(str()),
	questionDetail: opt(str()),
	options: opt(arr(obj({ label: str(), detail: opt(str()), recommended: opt(bool()) }))),
	recommendedOption: opt(str()),
	reason: opt(str()),
	holdsUp: opt(str()),
	commits: opt(int()),
	testsPassed: opt(int()),
	diffAdded: opt(int()),
	diffRemoved: opt(int()),
	at: EpochMs,
});

const Answer = obj({ choice: str(), customText: opt(str()), by: str(), at: EpochMs });

const Attempt = obj({
	id: str(),
	session: union([SessionId, nul()]),
	startedAt: EpochMs,
	endedAt: union([EpochMs, nul()]),
	status: oneOf("launching", "running", "reported", "failed", "stopped", "cancelled"),
});

const Decision = obj({
	id: str(),
	question: str(),
	choice: str(),
	reason: opt(str()),
	sourceTaskId: opt(str()),
	sourceTitle: opt(str()),
	by: str(),
	at: EpochMs,
	supersededBy: opt(str()),
});

const DocLink = obj({ thingId: str(), title: str(), note: opt(str()), addedAt: EpochMs });

export const OldTask = obj({
	id: str(),
	title: str(),
	ownerChief: SessionId,
	ownerChiefName: opt(str()),
	createdAt: EpochMs,
	updatedAt: EpochMs,
	goal: str(),
	context: opt(str()),
	constraints: opt(str()),
	done: opt(str()),
	proof: opt(str()),
	workState: WorkState,
	execution: oneOf("idle", "busy", "subagents_working", "failed", "stopped", "archived"),
	subagentCount: int(),
	activityLine: opt(str()),
	checkAt: opt(union([EpochMs, nul()])),
	checkSetAt: opt(EpochMs),
	childSession: union([SessionId, nul()]),
	branch: union([str(), nul()]),
	worktreeId: union([str(), nul()]),
	worktreePath: union([str(), nul()]),
	model: union([Model, nul()]),
	orchestrate: bool(),
	attempts: arr(Attempt),
	latestReport: union([Report, nul()]),
	decisionAnswer: union([Answer, nul()]),
	previousWorkState: opt(WorkState),
	reviewNote: opt(str()),
	acceptedAt: union([EpochMs, nul()]),
	resolvedReason: opt(str()),
	stalledNudges: int(),
	requestId: opt(str()),
	priority: opt(oneOf("high", "normal", "low")),
	queueOrder: opt(int()),
	dependsOn: opt(str()),
	holdQueue: opt(bool()),
	useWorktree: opt(bool()),
	baseBranch: opt(str()),
	pulledFromQueue: opt(bool()),
});
export type OldTask = Static<typeof OldTask>;

const OldChief = obj({
	on: bool(),
	updatedAt: EpochMs,
	childLeadModel: union([Model, nul()]),
	holdUntil: union([EpochMs, nul()]),
	holdReason: opt(str()),
	heldTaskIds: arr(str()),
	lastWakeAt: union([EpochMs, nul()]),
	lastDigestBatchId: union([str(), nul()]),
});
export type OldChief = Static<typeof OldChief>;

export const OldBoard = obj({
	childLeadModel: union([Model, nul()]),
	/** By session. */
	chiefs: map(OldChief),
	tasks: map(OldTask),
	decisions: arr(Decision),
	docs: arr(DocLink),
	autoPull: opt(bool()),
	revision: int(),
});
export type OldBoard = Static<typeof OldBoard>;
export const EMPTY_OLD_BOARD: OldBoard = {
	childLeadModel: null,
	chiefs: {},
	tasks: {},
	decisions: [],
	docs: [],
	autoPull: true,
	revision: 0,
};

/** Pure, so the board can be read this way until its first change stores it. */
export function fromOld({ chiefs, tasks, childLeadModel, autoPull, ...kept }: OldBoard): Board {
	const [session, state] = newestOn(chiefs) ?? [null, undefined];
	const model = state?.childLeadModel ?? childLeadModel;
	const rules: OwnRules = {
		...(autoPull === false ? { start: "hand" } : {}),
		...(model === null ? {} : { levels: { standard: model } }),
	};
	const held = new Set(Object.values(chiefs).flatMap(({ heldTaskIds }) => heldTaskIds));
	return {
		...kept,
		chief: {
			session,
			past: [],
			holdUntil: state?.holdUntil ?? null,
			...(state?.holdReason === undefined ? {} : { holdReason: state.holdReason }),
			heldTaskIds: Object.values(tasks)
				.filter((task) => held.has(task.id) || isNews(task, session))
				.map(({ id }) => id),
			lastWakeAt: state?.lastWakeAt ?? null,
			lastDigestBatchId: state?.lastDigestBatchId ?? null,
		},
		rules,
		tasks: Object.fromEntries(Object.entries(tasks).map(([id, task]) => [id, ticketOf(task)])),
	};
}

/** The Chief that is on; of several, the one woken last. */
function newestOn(chiefs: OldBoard["chiefs"]): readonly [SessionId, OldChief] | undefined {
	const on = Object.entries(chiefs).filter(([, state]) => state.on) as [SessionId, OldChief][];
	return on.sort(([, a], [, b]) => (b.lastWakeAt ?? 0) - (a.lastWakeAt ?? 0) || b.updatedAt - a.updatedAt)[0];
}

/** Whether `session` has to hear of a task again: a report needs a review now, and it was never told of another Chief's. */
const isNews = ({ workState, ownerChief }: OldTask, session: SessionId | null) =>
	workState === "ready" || ((workState === "needs_you" || workState === "failed") && ownerChief !== session);

function ticketOf({
	ownerChief: _ownerChief,
	ownerChiefName: _ownerChiefName,
	priority: _priority,
	previousWorkState: _previousWorkState,
	pulledFromQueue: _pulledFromQueue,
	orchestrate,
	acceptedAt,
	...kept
}: OldTask): Ticket {
	return {
		...kept,
		level: "standard",
		team: orchestrate,
		...(kept.workState === "ready" ? { shipAs: "ask" } : {}),
		...(acceptedAt === null ? {} : { shipped: { how: "none", at: acceptedAt } }),
	};
}
