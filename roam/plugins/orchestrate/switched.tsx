import { Marker } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";

export function SwitchedMarker({ entry }: EntryRendererProps<{ readonly on: boolean; readonly mode?: string }>) {
	const { t } = useMessages(messages);
	const on = entry.data.mode !== undefined ? entry.data.mode !== "solo" : entry.data.on;
	return (
		<Marker.Root data-orchestrate-marker={on ? "on" : "off"} placement="center">
			<Marker.Label>
				<OrchestrateIcon />
				{t(on ? "onLabel" : "offLabel")}
			</Marker.Label>
		</Marker.Root>
	);
}
