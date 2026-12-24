// The usage button, for whatever draws the sidebar's foot. A token is known by its name, so gd-ui names it too instead of
// importing this file: a plugin's build reaches no other plugin's folder.
import { plugin } from "@earendil-works/pi-roam/v1/web";

export type UsageButtonProps = { readonly side: "top" | "inline-end" };

export const UsageButton = plugin("gdezan.provider-usage").component<UsageButtonProps>("button");
