// A condition in one line, the same wherever a page shows it.
import type { MessageData } from "@earendil-works/pi-roam/v1";
import type { Condition } from "./condition.ts";
import { messages } from "./messages.ts";

/** `clock`: how the reader's language writes a time. */
export function conditionWords(condition: Condition, clock: (at: number) => string): MessageData {
	switch (condition.kind) {
		case "active":
			return messages.message("isActive");
		case "queued":
			return condition.for === "place"
				? messages.message("queuedForPlace")
				: messages.message("queuedForResource", condition.resources.join(", "), condition.machine.name);
		case "waiting":
			switch (condition.on) {
				case "provider":
					return messages.message("pausedUntil", condition.name, clock(condition.until));
				case "tickets": {
					const titles = condition.tickets.map(({ title }) => title).join(", ");
					return messages.message(condition.cancelled ? "waitsOnCancelled" : "waitsOnTickets", titles);
				}
				case "target":
					return messages.message("waitsOnTarget", condition.name);
				case "person":
					return messages.message("waitsForPerson");
				case "chief":
					return messages.message("waitsForChief");
				case "start":
					return messages.message("waitsForStart");
			}
			break;
		case "offline":
			return messages.message("isOffline", condition.machine.name);
		case "stalled":
			return messages.message("isStalled", condition.why);
		case "unknown":
			return messages.message("isUnknown", condition.of);
	}
}
