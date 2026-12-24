import { defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";

const crowd = plugin("gdezan.crowd");
const Crowd = () => <button type="button">+</button>;

export default defineFacet((_host, self) => {
	for (const part of ["one", "two"]) composerPart(self, { slot: "controls", part: crowd.id(part), component: Crowd });
});
