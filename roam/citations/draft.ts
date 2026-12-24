import type { ComposerActions, ComposerValue } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { mentionPart } from "@earendil-works/pi-roam/v1/mentions";
import type { MentionChip } from "@earendil-works/pi-roam/v1/web/mentions";
import { type Citation, CitationMention, formatCitation } from "./citation.ts";

export function chip(citation: Citation): MentionChip {
	const words = (citation.comment || citation.quote).trim().replace(/\s+/g, " ");
	const label = words.replace(/^(.{39}).{2,}$/u, "$1…");
	return { ...mentionPart(CitationMention, citation, label), id: crypto.randomUUID() };
}

export function replace(actions: ComposerActions<MentionChip>, id: string, citation?: Citation) {
	let start = 0;
	for (const part of actions.getValue()) {
		if (typeof part === "string") start += part.length;
		else if (part.id === id) return actions.insert(citation ? chip(citation) : [], { at: { start, end: start + 1 } });
		else start++;
	}
	return false;
}

// Pi shares 200 KiB between up to 20 mentions. Reserve space for the tags that Pi adds around each one.
const tagBytes = 512;
export function warning(value: ComposerValue<MentionChip>, next?: Citation, replacing?: string) {
	const mentions = value.filter((part): part is MentionChip => typeof part !== "string" && part.kind === "mention");
	const count = mentions.length + (next && !replacing ? 1 : 0);
	if (count > 20 && (next || mentions.slice(20).some((part) => part.type === CitationMention.name))) return "limit";
	if (!count) return;
	const budget = Math.min(50 * 1024, Math.floor((200 * 1024) / Math.min(count, 20)) - tagBytes);
	const tooLong = (citation: Citation) => new TextEncoder().encode(formatCitation(citation)).length > budget;
	if (next && tooLong(next)) return "size";
	for (const part of mentions) {
		if (
			part.type === CitationMention.name &&
			part.id !== replacing &&
			checkValue(CitationMention.subject, part.subject) === undefined &&
			tooLong(part.subject as Citation)
		)
			return "size";
	}
	return undefined;
}
