import { obj, plugin } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";

export const deskPlugin = plugin("gdezan.desk");
export const Desk = deskPlugin.thing("desk", { implements: Machine, version: 1, input: obj({}), ticks: {} });

/** Set in the environment, which the test shares with its server: the desk can't be reached. */
export const DESK_OFF = "GD_UI_TEST_DESK_OFF";
/** Set as `DESK_OFF` is: the agents can run commands on the desk. */
export const DESK_RUNS = "GD_UI_TEST_DESK_RUNS";
