// Which deployment has which target, over the boards of all projects: two Chiefs that deploy to one installation take
// turns. A board can't look into another one's transaction, so the claims are kept here.
import {
	bool,
	type FacetHost,
	isChordError,
	map,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	query,
	SessionId,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { Board, Ticket } from "./contract.ts";
import { chiefPlugin } from "./plugin.ts";
import { type BoardSide, type Call, type ChiefThingId, placeOf, refused } from "./project-board.ts";
import { isDeploying } from "./queue.ts";
import { endSession } from "./thread.ts";

/**
 * `session`: its thread, once it has one. `claim`: new each time the ticket claims it, so that a release that was decided
 * before that does nothing.
 */
const Claim = obj({ thing: str<ChiefThingId>(), ticket: str(), session: opt(SessionId), claim: str() });
type Claim = Static<typeof Claim>;

/** Server code of this plugin only: it checks no caller. */
export const DeployTargets = chiefPlugin.local("deploy-targets", {
	version: 1,
	params: {},
	members: {
		/** By target. */
		claims: map(Claim),
		/**
		 * Answers whether the ticket has the target now. A board has one deployment in progress, so it takes over what an
		 * earlier one of the same board did not let go of yet.
		 */
		claim: method(obj({ target: str(), thing: str<ChiefThingId>(), ticket: str(), session: opt(SessionId) }), bool()),
		/** Nothing, once the ticket claimed it again. */
		letGo: method(obj({ target: str(), claim: str() })),
		/** The board is gone: stops the threads that deploy for it, and then lets go of its targets. */
		clear: method(obj({ thing: str<ChiefThingId>() })),
	},
});

const Claims = chiefPlugin.table("deploy-targets", {
	version: 1,
	columns: { target: str(), thing: str<ChiefThingId>(), ticket: str(), session: opt(SessionId), claim: str() },
	key: ["target"],
});
/** Far more than one Pi deploys to at once. */
const MOST = 1_000;

export function serveTargets(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DeployTargets, (_params, self) => {
		const table = self.table(Claims);
		const rows = self.query(table, query(Claims), MOST);
		const runtime = self.registry(ServerRuntime);
		return {
			claims: self.derive([rows], (now) =>
				Object.fromEntries(now[0].map(({ target, ...claim }): [string, Claim] => [target, claim])),
			),
			claim: (asked, ctx) =>
				self.tx(async (tx) => {
					const held = await tx.get(table, { target: asked.target });
					if (held !== undefined && held.thing !== asked.thing) return false;
					tx.put(table, { ...asked, claim: uuidv7() });
					return true;
				}, ctx),
			letGo: ({ target, claim }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(table, { target }))?.claim === claim) tx.delete(table, { target });
					return null;
				}, ctx),
			clear: async ({ thing }, ctx) => {
				for (const { session, ...claim } of rows.value)
					if (claim.thing === thing && session !== undefined)
						await runtime.value.host.root((root) => endSession(runtime.value, session, root), ctx);
				return self.tx(async (tx) => {
					for await (const { target, ...claim } of tx.rows(table, query(Claims)))
						if (claim.thing === thing) tx.delete(table, { target });
					return null;
				}, ctx);
			},
		};
	});
}

/**
 * Whether a deployment has its target, once it claimed it. Called after its board says that it is in progress, and
 * before its thread is told anything. Any other ticket needs none.
 */
export async function claimTarget(
	{ thing }: BoardSide,
	{ id, deploy, childSession }: Ticket,
	root: Call,
): Promise<boolean> {
	if (deploy === undefined) return true;
	const targets = await root.get(DeployTargets, {});
	if (
		!(await targets.claim(
			{ target: deploy, thing, ticket: id, ...(childSession === null ? {} : { session: childSession }) },
			root,
		))
	)
		return false;
	try {
		await placeOf(thing, root);
	} catch (error) {
		// The board was removed meanwhile, and what freed its targets may not have seen this claim.
		if (isChordError(error, "forbidden")) await targets.clear({ thing }, root);
		throw error;
	}
	return true;
}

export async function needsTarget(side: BoardSide, ticket: Ticket, ctx: Call): Promise<void> {
	if (!(await side.host.root((root) => claimTarget(side, ticket, root), ctx)))
		throw refused(`another project deploys to ${ticket.deploy} now`, "errorDeploying");
}

/** The claims of this board whose deployment is over, as far as `board` says. */
export const endedClaims = (thing: ChiefThingId, board: Board, claims: Readonly<Record<string, Claim>>) =>
	Object.entries(claims).flatMap(([target, { ticket, claim, ...held }]) =>
		held.thing === thing && !keepsTarget(board.tasks[ticket], target) ? [{ target, ticket, claim }] : [],
	);
const keepsTarget = (ticket: Ticket | undefined, target: string) =>
	ticket !== undefined && ticket.deploy === target && isDeploying(ticket);

/** Lets go of a claim, unless the ticket was put to work again meanwhile. */
export async function releaseTarget(
	{ board }: BoardSide,
	{ target, ticket, claim }: ReturnType<typeof endedClaims>[number],
	root: Call,
): Promise<void> {
	// Every change that came before the claim is through by then.
	if (keepsTarget((await board.now(root)).tasks[ticket], target)) return;
	await (await root.get(DeployTargets, {})).letGo({ target, claim }, root);
}
