import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { createContext, type RefObject } from "react";

/** Set by the card above the message box: where it is, and what it does as it shows and as it is done with. */
export type Docked = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	/** Puts the focus back in the message box. */
	readonly leave: () => void;
	/** The function that opens the card and puts the focus on it, while there is a card. */
	readonly reveal: RefObject<(() => void) | undefined>;
};

export const DockedContext = createContext<Docked | undefined>(undefined);
