import { type Context, idOf, PI_WORKSPACE, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type Held, type Read, useAction, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";
import { type ArmedResume, ProviderUsageKind, type Usage } from "./contract.ts";

const INFO = ["info"] as const;
const USAGE = ["usage"] as const;
const RECOVERY = ["usage", "autoResumeDefault", "armed"] as const;

type UsageContract = (typeof ProviderUsageKind)["contract"];

/** The Pi's provider usage thing, held while the caller shows it. */
function useUsageHeld<const R extends Read<UsageContract>>(
	read: R,
): { readonly held: Held<UsageContract, R> | undefined; readonly loading: boolean } {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: ProviderUsageKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(ProviderUsageKind, row);
	const hold = useThing(ProviderUsageKind, at ?? PI_WORKSPACE, thing, read);
	// Without a thing this person may see, its hold loads for good.
	const loading =
		pi.kind === "loading" || listed.kind === "loading" || (thing !== undefined && hold.kind === "loading");
	return { held: hold.kind === "ready" ? hold.held : undefined, loading };
}

/** The Pi's reading (`undefined`: loading, or not this person's to read) and a check of it now. */
export function useUsage(): {
	readonly usage: Usage | undefined;
	readonly refresh: () => void;
	readonly checking: boolean;
	readonly error: string | undefined;
} {
	const { held } = useUsageHeld(USAGE);
	const { run, pending, error } = useAction(held);
	const read = held?.can.read;
	const refresh = useCallback(() => {
		if (read !== undefined) void run((ctx) => read.refresh({}, ctx));
	}, [read, run]);
	return { usage: held?.data.usage, refresh, checking: pending, error };
}

export type ResumeAt = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly failedAt: ArmedResume["failedAt"];
	readonly resetAt: ArmedResume["resetAt"];
};

/** The reading, which conversations are set to resume, and what changes that. */
export function useUsageRecovery() {
	const { held, loading } = useUsageHeld(RECOVERY);
	const { run, overlap, pending, error } = useAction(held);
	const resuming = useAction(held);
	const read = held?.can.read;
	const edit = held?.can.edit;
	const change = useCallback(
		(call: (ctx: Context) => Promise<unknown>) => void run(async (ctx) => void (await call(ctx))),
		[run],
	);
	const refresh = useCallback(() => {
		if (read !== undefined) void overlap((ctx) => read.refresh({}, ctx));
	}, [read, overlap]);
	const arm = useCallback(
		(at: ResumeAt) => {
			if (edit !== undefined) change((ctx) => edit.arm(at, ctx));
		},
		[edit, change],
	);
	const { run: resume } = resuming;
	const resumeNow = useCallback(
		(at: { readonly session: SessionId; readonly conversation: ConversationKey; readonly model?: ModelChoice }) => {
			if (edit !== undefined) void resume(async (ctx) => void (await edit.resumeNow(at, ctx)));
		},
		[edit, resume],
	);
	const disarm = useCallback(
		(at: Pick<ArmedResume, "session" | "conversation" | "failedAt">) => {
			if (edit !== undefined) change((ctx) => edit.disarm(at, ctx));
		},
		[edit, change],
	);
	const setAutoResumeDefault = useCallback(
		(enabled: boolean) => {
			if (edit !== undefined) change((ctx) => edit.setAutoResumeDefault({ enabled }, ctx));
		},
		[edit, change],
	);
	return {
		loading,
		usage: held?.data.usage,
		autoResumeDefault: held?.data.autoResumeDefault,
		armed: held?.data.armed,
		canEdit: edit !== undefined,
		refresh,
		arm,
		disarm,
		resumeNow,
		setAutoResumeDefault,
		pending,
		resuming: resuming.pending,
		error: error ?? resuming.error,
	};
}
