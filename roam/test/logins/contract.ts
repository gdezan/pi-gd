import { editor, obj, plugin, str } from "@earendil-works/pi-roam/v1";
import { ModelProvider, SignInMethod } from "@earendil-works/pi-roam/v1/providers";

export const testLoginsPlugin = plugin("gdezan.test-logins");

/** A login to pi-ai's provider `type`, whose token is `token`. */
export const TestLogin = testLoginsPlugin.thing("login", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({ type: str(), method: SignInMethod, token: str() }),
});
