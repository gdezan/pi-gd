// The owners' lists of the whole Pi: everyone, every group and every open invite link.
import {
	compareNames,
	type PersonId,
	type PiLinkRow,
	type PiPersonRow,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	GroupIcon,
	LinkIcon,
	PersonDetails,
	PersonIcon,
	RowList,
	RowNote,
	SheetFrame,
	useLinks,
	useMessages,
	useSheet,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useAllGroups, useAllInviteLinks, useAllPeople, usePlaceAt } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useState } from "react";
import { messages } from "../messages.ts";
import { InviteSheet } from "./invite.tsx";
import styles from "./screen.module.css";

export function People() {
	const { t } = useMessages(messages);
	const listed = useAllPeople();
	const sheet = useSheet();
	const [shown, setShown] = useState<PersonId>();
	const rows = listed.kind === "ready" ? [...listed.rows].sort(compareNames) : undefined;
	const person = rows?.find((each) => each.person === shown);
	// Gone only from a ready list: a refused one says so above and keeps the sheet.
	const gone = rows !== undefined && shown !== undefined && person === undefined;
	useEffect(() => {
		if (gone && sheet.isOpen("person")) sheet.close();
	}, [gone, sheet]);
	const roles = (row: PiPersonRow) => (row.owner ? t("screenOwner") : t("screenRoles", row.roleCount));
	return (
		<>
			<ErrorLine text={listed.kind === "failed" ? listed.error : undefined} />
			<div className={styles.card}>
				<RowList data={{ "data-gd-settings-people": "" }}>
					{rows?.map((row) => (
						<ValueRow
							data={{ "data-gd-settings-person": row.person }}
							description={roles(row)}
							Icon={PersonIcon}
							key={row.person}
							label={row.name}
							onChoose={() => {
								setShown(row.person);
								sheet.open("person");
							}}
						/>
					))}
				</RowList>
			</div>
			{person && sheet.isOpen("person") ? (
				<SheetFrame onClose={sheet.close} title={person.name}>
					<PersonDetails person={person.person} />
				</SheetFrame>
			) : null}
		</>
	);
}

export function Groups({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const listed = useAllGroups();
	const links = useLinks();
	const rows = listed.kind === "ready" ? [...listed.rows].sort((a, b) => a.name.localeCompare(b.name)) : undefined;
	return (
		<>
			<ErrorLine text={listed.kind === "failed" ? listed.error : undefined} />
			{rows?.length === 0 ? <RowNote>{t("screenNoGroups")}</RowNote> : null}
			<div className={styles.card}>
				<RowList data={{ "data-gd-settings-groups": "" }}>
					{rows?.map((row) => (
						<ValueRow
							data={{ "data-gd-settings-group-row": row.group }}
							href={links.href({
								kind: "group",
								workspace: row.managedBy.kind === "workspace" ? row.managedBy.workspace : pi,
								group: row.group,
							})}
							Icon={GroupIcon}
							key={row.group}
							label={row.name}
							value={t("screenMembers", row.members)}
						/>
					))}
				</RowList>
			</div>
		</>
	);
}

export function InviteLinksList() {
	const { t } = useMessages(messages);
	const listed = useAllInviteLinks();
	const placeAt = usePlaceAt();
	const sheet = useSheet();
	const [shown, setShown] = useState<PiLinkRow>();
	const rows =
		listed.kind === "ready" ? [...listed.rows].sort((a, b) => a.link.expiresAt - b.link.expiresAt) : undefined;
	const live = rows?.find((each) => each.invite === shown?.invite);
	return (
		<>
			<ErrorLine text={listed.kind === "failed" ? listed.error : undefined} />
			{rows?.length === 0 ? <RowNote>{t("screenNoLinks")}</RowNote> : null}
			<div className={styles.card}>
				<RowList data={{ "data-gd-settings-links": "" }}>
					{rows?.map((row) => (
						<ValueRow
							data={{ "data-gd-settings-invite": row.invite }}
							description={t("screenExpires", new Date(row.link.expiresAt).toLocaleDateString())}
							Icon={LinkIcon}
							key={row.invite}
							label={row.link.note || placeAt(row.workspace, row.place)}
							onChoose={() => {
								setShown(row);
								sheet.open("invite");
							}}
							value={row.link.note ? placeAt(row.workspace, row.place) : undefined}
						/>
					))}
				</RowList>
			</div>
			{shown && sheet.isOpen("invite") ? (
				<InviteSheet
					gone={rows !== undefined && live === undefined}
					key={shown.invite}
					onClose={sheet.close}
					row={live ?? shown}
				/>
			) : null}
		</>
	);
}
