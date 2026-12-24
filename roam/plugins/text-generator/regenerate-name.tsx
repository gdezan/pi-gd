// Regenerate session name: a command for the open session, and an item under Rename in each session's menu in the rail.
import { forbidden, type Host, sessionOf, withTicks } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AutoAwesomeIcon,
	type Command,
	type Held,
	useAction,
	useHost,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandGroup, CommandItem } from "@earendil-works/pi-roam/v1/web/commands";
import { useEffect } from "react";
import { SessionText } from "./contract.ts";
import { messages } from "./messages.ts";
import { textGeneratorPlugin } from "./plugin.ts";

export const RegenerateName: Command = {
	id: textGeneratorPlugin.id("regenerate-name"),
	title: messages.message("regenerate"),
	icon: AutoAwesomeIcon,
};

// A menu item is no component and is handed no host, so one the page keeps mounted (`MenuHost`) lends it the page's.
let pageHost: Host | undefined;

export function MenuHost() {
	const host = useHost();
	useEffect(() => {
		pageHost = host;
	}, [host]);
	return null;
}

export const RegenerateInMenu: RailAction = {
	id: RegenerateName.id,
	title: messages.message("regenerateShort"),
	icon: AutoAwesomeIcon,
	order: 31,
	appliesTo: (row) => row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name,
	run: async (row, context) => {
		await pageHost!.root(async (ctx) => {
			const text = await ctx.get(SessionText, { session: sessionOf(row.workspace) });
			const configure = withTicks(text, "configure");
			if (configure === undefined) throw notAllowed();
			await configure.regenerateName({}, ctx);
		}, context);
	},
};

function notAllowed() {
	return forbidden("text-generator: renaming needs Configure", { message: messages.message("notAllowed") });
}

/** A page of its one choice, as Archive session's: a pick's refusal shows in Pi Roam's own notice. */
export function RegeneratePage({ held }: { readonly held: Held<typeof SessionText, readonly ["suggestion"]> }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	return (
		<CommandGroup title={messages.message("regenerate")}>
			<CommandItem
				icon={AutoAwesomeIcon}
				onPick={() => action.run((ctx) => held.can.configure!.regenerateName({}, ctx))}
				title={t("regenerate")}
			/>
		</CommandGroup>
	);
}
