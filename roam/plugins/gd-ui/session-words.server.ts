// Each session's last words, as its worker told them: kept here so that a list shows them without starting a worker.
// They quote a private conversation, so they are no value of gd-ui's thing, which everyone in Pi reads.
import {
	type Admit,
	allow,
	constant,
	contribute,
	deny,
	eq,
	type FacetHost,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionWords } from "./contract.ts";
import { gdUiPlugin } from "./plugin.ts";

const Words = gdUiPlugin.table("session-words", {
	version: 1,
	columns: { session: str<SessionId>(), words: str() },
	key: ["session"],
});

/** Server code of this plugin only: it checks no caller. */
const Store = gdUiPlugin.local("session-words-store", {
	version: 1,
	params: {},
	members: {
		words: queries(str(), { of: obj({ session: SessionId }) }),
		tell: method(obj({ session: SessionId, words: union([str(), nul()]) })),
	},
});

export function sessionWordsServer(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Store, (_params, self) => {
		const table = self.table(Words);
		return {
			words: self.queries(
				table,
				{ map: ({ words }) => words },
				{ of: ({ session }: { session: SessionId }) => query(Words).where((row) => eq(row.session, session)) },
			),
			tell: ({ session, words }, ctx) =>
				self.tx(async (tx) => {
					if (words === null) tx.delete(table, { session });
					else if ((await tx.get(table, { session }))?.words !== words) tx.put(table, { session, words });
					return null;
				}, ctx),
		};
	});
	host.serve(
		SessionWords,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(Store, {});
			return {
				words: () =>
					self.derive(
						[self.liveQuery(store.words.of, { session }, { first: 1 })],
						([{ rows }]) => rows[0] ?? null,
					),
				tell: ({ words }, ctx) => store.tell({ session, words }, ctx),
			};
		},
		{ admit },
	);
	contribute(host, gdUiPlugin.id("session-words-removed"), (self) => {
		self.contribute(SessionRemoved, async (session, ctx) => {
			await (await ctx.get(Store, {})).tell({ session, words: null }, ctx);
		});
	});
}

const DENIED = deny("gd-ui: no access to this session's words");

/** Reading for whoever may read the session, telling for its own worker: no other session's agents get either. */
const admit: Admit<typeof SessionWords, PiRoamPrincipal> = ({ session }, principal, self) => {
	switch (principal.kind) {
		case "server":
			return constant(allow({ granted: ["read", "report"] }));
		case "worker":
			return constant(principal.session === session ? allow({ granted: ["report"] }) : DENIED);
		case "person": {
			const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
			return self.derive([answer], ([given]) =>
				given?.ticks.includes("read") ? allow({ granted: ["read"] }) : DENIED,
			);
		}
	}
};
