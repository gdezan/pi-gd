// What Chief writes in its session's transcript.
import { chiefPlugin } from "./plugin.ts";

/** Where Chief mode was switched. */
export const ChiefSwitched = chiefPlugin.entry<{ readonly on: boolean }>("switched");

/** The threads one dispatch started. The card reads each task's current state from the board. */
export const ChiefDispatch = chiefPlugin.entry<{ readonly taskIds: string[]; readonly note?: string }>("dispatch");

/** Where the digest of what happened while the person was away stands. The card reads the board, so it stays live. */
export const ChiefDigest = chiefPlugin.entry<{ readonly batchId: string; readonly summary?: string }>("digest");

/** Where Chief was woken to look at a thread at work. The page hides it, and its turn too when all was well. */
export const ChiefCheckpoint = chiefPlugin.entry<{ readonly taskId: string; readonly title: string }>("checkpoint");
