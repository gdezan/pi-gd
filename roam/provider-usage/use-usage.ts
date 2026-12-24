import { idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { useAction, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";
import { ProviderUsageKind, type Usage } from "./contract.ts";

const INFO = ["info"] as const;
const USAGE = ["usage"] as const;

/** The Pi's reading (`undefined`: loading, or not this person's to read) and a check of it now. */
export function useUsage(): {
	readonly usage: Usage | undefined;
	readonly refresh: () => void;
	readonly checking: boolean;
	readonly error: string | undefined;
} {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: ProviderUsageKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(ProviderUsageKind, row);
	const hold = useThing(ProviderUsageKind, at ?? PI_WORKSPACE, thing, USAGE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { run, pending, error } = useAction(held);
	const read = held?.can.read;
	const refresh = useCallback(() => {
		if (read !== undefined) void run((ctx) => read.refresh({}, ctx));
	}, [read, run]);
	return { usage: held?.data.usage, refresh, checking: pending, error };
}
