import { type Context, idOf, PI_WORKSPACE, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { type Held, type Read, useAction, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";
import { type ArmedResume, type ProviderCooldown, ProviderUsageKind, type Usage } from "./contract.ts";

const INFO = ["info"] as const;
const USAGE = ["usage", "armed", "cooldowns"] as const;
const RECOVERY = ["usage", "autoResumeDefault", "armed", "cooldowns"] as const;
const NO_RECORDS: Readonly<Record<string, never>> = {};

type UsageContract = (typeof ProviderUsageKind)["contract"];

export type ResumeAllArgs = {
	readonly provider?: ProviderId;
	readonly model?: ModelChoice;
};

export type DisarmAllArgs = {
	readonly provider?: ProviderId;
};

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

/** The Pi's reading (`undefined`: loading, or not this person's to read), the paused conversations and their controls. */
export function useUsage(): {
	readonly usage: Usage | undefined;
	readonly armed: Readonly<Record<string, ArmedResume>>;
	readonly cooldowns: Readonly<Record<string, ProviderCooldown>>;
	readonly canEdit: boolean;
	readonly refresh: () => void;
	readonly resumeAll: (at: ResumeAllArgs) => void;
	readonly disarmAll: (at: DisarmAllArgs) => void;
	readonly checking: boolean;
	readonly resuming: boolean;
	readonly cancelling: boolean;
	readonly pending: boolean;
	readonly error: string | undefined;
} {
	const { held } = useUsageHeld(USAGE);
	const check = useAction(held);
	const resuming = useAction(held);
	const cancelling = useAction(held);
	const read = held?.can.read;
	const edit = held?.can.edit;
	const { run: runCheck } = check;
	const refresh = useCallback(() => {
		if (read !== undefined) void runCheck((ctx) => read.refresh({}, ctx));
	}, [read, runCheck]);
	const { run: runResume } = resuming;
	const resumeAll = useCallback(
		(at: ResumeAllArgs) => {
			if (edit !== undefined) void runResume((ctx) => edit.resumeAll(at, ctx));
		},
		[edit, runResume],
	);
	const { run: runCancel } = cancelling;
	const disarmAll = useCallback(
		(at: DisarmAllArgs) => {
			if (edit !== undefined) void runCancel((ctx) => edit.disarmAll(at, ctx));
		},
		[edit, runCancel],
	);
	return {
		usage: held?.data.usage,
		armed: held?.data.armed ?? NO_RECORDS,
		cooldowns: held?.data.cooldowns ?? NO_RECORDS,
		canEdit: edit !== undefined,
		refresh,
		resumeAll,
		disarmAll,
		checking: check.pending,
		resuming: resuming.pending,
		cancelling: cancelling.pending,
		pending: check.pending || resuming.pending || cancelling.pending,
		error: check.error ?? resuming.error ?? cancelling.error,
	};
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
	const resumingAll = useAction(held);
	const cancelling = useAction(held);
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
	const { run: resumeAllRun } = resumingAll;
	const resumeAll = useCallback(
		(at: ResumeAllArgs) => {
			if (edit !== undefined) void resumeAllRun((ctx) => edit.resumeAll(at, ctx));
		},
		[edit, resumeAllRun],
	);
	const disarm = useCallback(
		(at: Pick<ArmedResume, "session" | "conversation" | "failedAt">) => {
			if (edit !== undefined) change((ctx) => edit.disarm(at, ctx));
		},
		[edit, change],
	);
	const { run: cancel } = cancelling;
	const disarmAll = useCallback(
		(at: DisarmAllArgs) => {
			if (edit !== undefined) void cancel((ctx) => edit.disarmAll(at, ctx));
		},
		[edit, cancel],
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
		armed: held?.data.armed ?? NO_RECORDS,
		cooldowns: held?.data.cooldowns ?? NO_RECORDS,
		canEdit: edit !== undefined,
		refresh,
		arm,
		disarm,
		resumeNow,
		resumeAll,
		disarmAll,
		setAutoResumeDefault,
		pending,
		resuming: resuming.pending || resumingAll.pending,
		cancelling: cancelling.pending,
		error: error ?? resuming.error ?? resumingAll.error ?? cancelling.error,
	};
}
