// What Chief writes in its session's transcript.
import { chiefPlugin } from "./plugin.ts";

/** Where Chief mode was switched. */
export const ChiefSwitched = chiefPlugin.entry<{ readonly on: boolean }>("switched");

/** The threads one dispatch started. The card reads each task's current state from the board. */
export const ChiefDispatch = chiefPlugin.entry<{ readonly taskIds: string[]; readonly note?: string }>("dispatch");

/**
 * What Chief was told its threads did. The card reads the board, so it stays live. `outcomes`: those of `taskIds` whose
 * work shipped. Where there are none the news is Chief's to handle, and the card shows only while something waits for the
 * person. Entries from before have neither, and always show.
 */
export const ChiefDigest = chiefPlugin.entry<{
	readonly batchId: string;
	readonly summary?: string;
	readonly taskIds?: string[];
	readonly outcomes?: string[];
}>("digest");

/** Where Chief was woken to look at a thread at work, or told of a machine (without `taskId`). The page hides it, and its turn too when all was well. */
export const ChiefCheckpoint = chiefPlugin.entry<{ readonly taskId?: string; readonly title: string }>("checkpoint");
