import { Marker } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { Mode } from "./contract.ts";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { MODE_WORDS } from "./mode-words.ts";

export function SwitchedMarker({ entry }: EntryRendererProps<{ readonly on: boolean; readonly mode?: Mode }>) {
	const { t } = useMessages(messages);
	return (
		<Marker.Root data-orchestrate-marker={entry.data.mode ?? (entry.data.on ? "team" : "solo")} placement="center">
			<Marker.Label>
				<OrchestrateIcon />
				{t(MODE_WORDS[entry.data.mode ?? (entry.data.on ? "team" : "solo")][0])}
			</Marker.Label>
		</Marker.Root>
	);
}
