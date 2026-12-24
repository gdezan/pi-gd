import { defineFacet } from "@earendil-works/pi-roam/v1";
import { HostPhoneRail } from "@earendil-works/pi-roam/v1/web/chrome";

export default defineFacet((_host, self) => self.contribute(HostPhoneRail, 8));
