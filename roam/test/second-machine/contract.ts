import { editor, obj, plugin, str } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";

export const secondMachinePlugin = plugin("gdezan.test-second-machine");

export const SecondMachine = secondMachinePlugin.thing("machine", {
	implements: Machine,
	version: 1,
	make: { atLeast: editor, for: "people" },
	/** `heavyDir`: where its `heavy` keeps its lock. */
	input: obj({ home: str(), heavyDir: str() }),
	ticks: {},
});
