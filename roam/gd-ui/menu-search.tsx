// What the command menu finds for a query beside commands: sessions, projects, documents and whatever else a plugin lets
// people mention and open. The sources are Pi Roam's own; this renders them and gathers what they answer.
import type { JsonValue, MessageData, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { type Destination, type Target, useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
	type Found,
	groupOrder,
	groupRank,
	type ListGroup,
	type ListReport,
	type MentionTypeEntry,
	MentionTypes,
	useReportedList,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { type ComponentType, memo, type ReactNode, useCallback, useMemo } from "react";

export type FoundItem = {
	readonly key: string;
	readonly label: string;
	readonly hint: string | undefined;
	readonly icon: ComponentType;
	readonly score: number;
	readonly target: Target;
	readonly to: Destination | undefined;
};

type Source = {
	readonly key: string;
	readonly component: NonNullable<MentionTypeEntry["page"]["source"]>;
	readonly entry: MentionTypeEntry;
};

const LIMITS = { group: 20, step: 20 } as const;

/** What `query` finds at `workspace`: the sources to render, the items found for it now, whether all have answered. */
export function useFound(
	query: string,
	workspace: WorkspaceId | undefined,
): { readonly sources: ReactNode; readonly items: readonly FoundItem[]; readonly done: boolean } {
	const types = useRegistry(MentionTypes);
	const where = useMemo<MentionWhere | undefined>(
		() => (workspace === undefined ? undefined : { workspace }),
		[workspace],
	);
	const groups = useMemo((): readonly ListGroup<Source, MessageData>[] => {
		const byKey = new Map<
			string,
			{ key: string; title: MessageData; rank: number; plugin: string; sources: Source[] }
		>();
		for (const { value: entry, plugin } of types?.values() ?? []) {
			const component = entry.page.source;
			if (component === undefined || entry.page.open === undefined) continue;
			const key = entry.group === "own" ? entry.type.name : entry.group;
			const group = byKey.get(key) ?? {
				key,
				title: entry.page.title,
				rank: groupRank(entry.group),
				plugin,
				sources: [],
			};
			group.sources.push({ key: entry.type.name, component, entry });
			byKey.set(key, group);
		}
		return [...byKey.values()].sort(groupOrder);
	}, [types]);
	const asked = useMemo(() => ({ query }), [query]);
	const list = useReportedList<Source, { readonly query: string }, FoundItem, MessageData>(asked, groups, LIMITS);
	if (where === undefined || query === "") return { sources: null, items: [], done: query === "" };
	const current = list.shown?.asked.query === query;
	return {
		sources: list.sources.map((source) => (
			<FromSource key={source.key} query={query} report={list.reporterOf(source)} source={source} where={where} />
		)),
		items: current ? (list.shown?.groups ?? []).flatMap((group) => group.items.slice(0, group.found)) : [],
		done: list.done,
	};
}

const FromSource = memo(function FromSource({
	source,
	query,
	where,
	report,
}: {
	readonly source: Source;
	readonly query: string;
	readonly where: MentionWhere;
	readonly report: (found: ListReport<FoundItem>) => void;
}) {
	const { component: Component, entry } = source;
	const mapped = useCallback(
		(found: Found<JsonValue>) => {
			const items: FoundItem[] = [];
			for (const item of found.items) {
				const at = entry.page.open?.(item.subject, item.label, where);
				if (at?.kind !== "target") continue;
				items.push({
					key: `${entry.type.name}:${item.key}`,
					label: item.label,
					hint: item.hint,
					icon: item.icon ?? entry.page.icon,
					score: item.score,
					target: at.target,
					to: at.to,
				});
			}
			report({ query: found.query, items, done: found.done, error: found.error });
		},
		[entry, where, report],
	);
	return <Component base purpose="open" query={query} report={mapped} scope={where} where={where} />;
});
