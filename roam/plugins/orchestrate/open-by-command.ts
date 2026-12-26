import { type Popup, useSheet } from "@earendil-works/pi-roam/v1/web";

/**
 * Opens `popup` for a command. A pick of the command menu runs before the menu's step back in the history lands, and a
 * popup open by then closes with that step. Over another sheet, which keeps the menu's entry, there is no such step.
 */
export function useOpenByCommand(popup: Popup): () => void {
	const sheet = useSheet();
	return () => {
		const open = () => popup.onOpenChange(true);
		if (history.state?.roamSheet === undefined) return open();
		// A sheet shows at once over an open one alone; else it waits for the step back, and its close takes it out again.
		sheet.open("probe");
		const overSheet = sheet.isOpen("probe");
		sheet.close();
		if (overSheet) open();
		else addEventListener("popstate", open, { once: true });
	};
}
