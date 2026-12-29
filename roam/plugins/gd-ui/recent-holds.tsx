// The last two sessions and leads' pages the person left stay held a while, so that going back draws them at once. Pi
// Roam itself keeps what a screen held for half a minute.
import { type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation, ConversationChoice, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useLocate } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef, useState } from "react";
import { useLead } from "./project-lead.tsx";

const KEPT = 2;
const KEPT_MS = 2 * 60_000;

/** A session, or a project whose lead's page it is. */
type Visit = { readonly workspace: WorkspaceId; readonly lead: boolean };

/** `at`: the workspace of the page on screen, whose kind is `kind`. */
export function RecentHolds({ at, kind }: { readonly at: WorkspaceId | undefined; readonly kind: string | undefined }) {
	const route = useRoute();
	const inSession = kind === SessionWorkspace.name;
	const onThing = !inSession && route.kind === "target" && route.target.kind === "thing";
	const lead = useLead(onThing ? at : undefined);
	const unknown = at !== undefined && (kind === undefined || lead === null);
	const visited = inSession || lead?.selected ? at : undefined;
	const [left, setLeft] = useState<readonly (Visit & { readonly until: number })[]>([]);
	const here = useRef<Visit>(undefined);
	useEffect(() => {
		const before = here.current;
		if (unknown || before?.workspace === visited) return;
		here.current = visited === undefined ? undefined : { workspace: visited, lead: !inSession };
		setLeft((kept) => {
			const others = kept.filter((each) => each.workspace !== visited && each.workspace !== before?.workspace);
			return before === undefined ? others : [{ ...before, until: Date.now() + KEPT_MS }, ...others].slice(0, KEPT);
		});
	}, [unknown, visited, inSession]);
	useEffect(() => {
		if (left.length === 0) return;
		const timer = setTimeout(
			() => setLeft((kept) => kept.filter(({ until }) => until > Date.now())),
			Math.min(...left.map(({ until }) => until)) - Date.now(),
		);
		return () => clearTimeout(timer);
	}, [left]);
	return left.map((each) =>
		each.lead ? (
			<KeptLead key={each.workspace} project={each.workspace} />
		) : (
			<KeptSession key={each.workspace} session={sessionOf(each.workspace)} />
		),
	);
}

const NOTHING = [] as const;

/** What the session's screen and its message box read first. */
function KeptSession({ session }: { readonly session: SessionId }) {
	const main = useMainConversation(session);
	const conversation = main.kind === "ready" ? { session, conversation: main.main } : undefined;
	useLocate({ kind: "workspace", workspace: session });
	useHeld(AgentConversation, conversation, NOTHING);
	useHeld(ConversationChoice, conversation, NOTHING);
	useSessionModels(session, "own");
	return null;
}

const KeptLead = ({ project }: { readonly project: WorkspaceId }) => useLead(project)?.warm ?? null;
