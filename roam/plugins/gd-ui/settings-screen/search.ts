// What the search finds: every entry and page of the place, the person's preferences, gd-ui's switches and sizes, and
// the screens elsewhere.
import type { ThingId } from "@earendil-works/pi-roam/v1";
import { useMe, useMessages, useMessageText, useNames, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute, meRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { PreferenceViews } from "@earendil-works/pi-roam/v1/web/preferences";
import { GdUiKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { PIECE_NAMES, PIECES } from "../pieces.ts";
import { shownPiece } from "../settings.tsx";
import { AREAS } from "../sizes.ts";
import { CATEGORY_WORDS } from "./categories.ts";
import { useCommonSettings } from "./common-settings.ts";
import type { Entries } from "./entries.ts";
import type { Page } from "./pages.tsx";

export type Hit = {
	readonly id: string;
	readonly title: string;
	readonly where: string;
	readonly words: string;
} & ({ readonly go: () => void; readonly href?: undefined } | { readonly href: string; readonly go?: undefined });

const RESULTS = 30;

export function useHits(
	entries: Entries,
	pages: readonly Page[],
	onEntry: (thing: ThingId) => void,
	onPage: (page: string) => void,
): (query: string) => readonly Hit[] {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const names = useNames();
	const me = useMe();
	const href = useModalRouteHref();
	const views = useRegistry(PreferenceViews) ?? [];
	const theirs = useCommonSettings();
	const all = [...(entries.here ?? []), ...(entries.above ?? [])];
	const global = pages.some(({ page }) => page === "common");

	return (query) => {
		const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
		if (words.length === 0) return [];
		const found: Hit[] = all.map((entry) => {
			const category = t(CATEGORY_WORDS[entry.category]);
			return {
				id: entry.row.thing,
				title: entry.title,
				where: entry.aside ? `${category} · ${entry.aside}` : category,
				words: `${entry.words} ${names.kind(entry.row.kind)} ${category}`,
				go: () => onEntry(entry.row.thing),
			};
		});
		for (const page of pages) {
			const where =
				page.category === "top" || page.category === "set" ? t("screenTitle") : t(CATEGORY_WORDS[page.category]);
			found.push({
				id: page.page,
				title: page.title,
				where,
				words: `${page.words ?? ""} ${where}`,
				go: () => onPage(page.page),
			});
		}
		for (const { part, kind, title } of theirs) {
			const entry = all.find(({ row }) => row.kind === kind);
			if (entry)
				found.push({
					id: part,
					title: text(title),
					where: entry.title,
					words: "",
					go: () => onEntry(entry.row.thing),
				});
		}
		const look = all.find(({ row }) => row.kind === GdUiKind.name);
		if (look) {
			for (const piece of PIECE_NAMES)
				found.push({
					id: `piece-${piece}`,
					title: t(`${piece}Name`),
					where: `${look.title} · ${t(`${PIECES[piece].group}Group`)}`,
					words: t(`${piece}Line`),
					go: () => {
						shownPiece.set(piece);
						onEntry(look.row.thing);
					},
				});
			for (const area of AREAS)
				found.push({
					id: `size-${area}`,
					title: t("screenSizeOf", t(`${area}Size`)),
					where: `${look.title} · ${t("sizeGroup")}`,
					words: `font ${t(`${area}Covers`)}`,
					go: () => onEntry(look.row.thing),
				});
		}
		if (global && me?.kind === "person") {
			for (const { preference, title, description } of views)
				found.push({
					id: preference.name,
					title: text(title),
					where: t("screenPreferences"),
					words: description === undefined ? "" : text(description),
					go: () => onPage("common"),
				});
			const elsewhere = [
				["profile", "screenProfile", "account name", { kind: "profile" }],
				["preferences", "screenPreferences", "personal", { kind: "preferences" }],
				["keys", "screenKeys", "hotkeys bindings", { kind: "section", name: "keys" }],
				["sign-ins", "screenSignIns", "devices another device login", { kind: "sign-ins" }],
			] as const;
			for (const [id, words, more, section] of elsewhere)
				found.push({
					id,
					title: t(words),
					where: t("screenElsewhere"),
					words: more,
					href: href(MeModalRoute, meRoute.format(section)),
				});
		}
		const rank = (hit: Hit) => {
			const title = hit.title.toLocaleLowerCase();
			const rest = `${title} ${hit.where} ${hit.words}`.toLocaleLowerCase();
			if (!words.every((word) => rest.includes(word))) return 3;
			if (title.startsWith(words[0]!)) return 0;
			return words.every((word) => title.includes(word)) ? 1 : 2;
		};
		return found
			.map((hit) => [rank(hit), hit] as const)
			.filter(([at]) => at < 3)
			.sort(([a, x], [b, y]) => a - b || x.title.localeCompare(y.title))
			.slice(0, RESULTS)
			.map(([, hit]) => hit);
	};
}
