import { Marker } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";

export function SwitchedMarker({ entry }: EntryRendererProps<{ readonly on: boolean }>) {
	const { t } = useMessages(messages);
	return (
		<Marker.Root data-orchestrate-marker={entry.data.on ? "on" : "off"} placement="center">
			<Marker.Label>
				<OrchestrateIcon />
				{t(entry.data.on ? "on" : "off")}
			</Marker.Label>
		</Marker.Root>
	);
}
