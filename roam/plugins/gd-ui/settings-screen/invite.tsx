// An open invite link's sheet: what it gives, who came through it, its address again and Revoke. Pi Roam's own sheet
// (`things/link-rows.tsx`) isn't exported.
import { CopyButton, Input } from "@earendil-works/elanor-react";
import { formatTime, isLoopback, type PiLinkRow } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckRow,
	ConfirmSheet,
	ErrorLine,
	LinkIcon,
	RowHeading,
	RowList,
	RowNote,
	RowSheet,
	useAction,
	useLinks,
	useMessages,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useInviteLink, usePlaceAt } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useState } from "react";
import { messages } from "../messages.ts";
import styles from "./screen.module.css";

const NO_READ = [] as const;
const UNTIL = { dateStyle: "medium", timeStyle: "short" } as const;

export function InviteSheet({
	row,
	gone,
	onClose,
}: {
	/** The link's row; once it is `gone`, as it was when pressed. */
	readonly row: PiLinkRow;
	readonly gone: boolean;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const { workspace, link } = row;
	const placeAt = usePlaceAt();
	const links = useLinks();
	const held = useWorkspace(workspace, NO_READ);
	const share = held.kind === "ready" ? held.held.can.share : undefined;
	const listed = useInviteLink(workspace, link.invite);
	const people = listed.kind === "ready" ? listed.rows : undefined;
	const action = useAction(share);
	// `undefined`: not asked for; `null`: none was kept for this link.
	const [url, setUrl] = useState<string | null>();
	const [revoking, setRevoking] = useState(false);
	const [remove, setRemove] = useState(true);
	const place = placeAt(workspace, row.place);
	const target = link.target?.name ?? place;
	const name = link.note || target;
	const by = link.by.kind === "person" || link.by.kind === "agent" ? link.by.name : undefined;
	const named = (goes: boolean) => (people ?? []).filter((each) => each.goes === goes).map((each) => each.name);
	const stay = named(false);
	const go = named(true);
	return (
		<RowSheet
			data={{ "data-gd-settings-invite-sheet": link.invite }}
			Icon={LinkIcon}
			line={t("inviteLine", target)}
			onClose={onClose}
			title={name}
		>
			{({ close }) => (
				<>
					<Gone close={close} gone={gone} />
					{url === undefined ? (
						<RowList>
							<ActionRow
								data={{ "data-gd-settings-invite-show": "" }}
								disabled={share === undefined || action.pending}
								Icon={LinkIcon}
								label={t("inviteShow")}
								onChoose={() =>
									share &&
									action.run(async (ctx) => {
										const kept = await share.inviteLink({ invite: link.invite }, ctx);
										setUrl(kept === null ? null : kept.url);
									})
								}
							/>
						</RowList>
					) : url === null ? (
						<RowNote>{t("inviteNotKept")}</RowNote>
					) : (
						<Address url={url} />
					)}
					<ErrorLine text={action.error} />
					<RowList>
						<ValueRow label={t("inviteTarget")} value={target} />
						<ValueRow label={t("inviteRole")} value={t(`role_${link.role}`)} />
						<ValueRow label={t("inviteUses")} value={t("inviteUsed", link.used, link.uses)} />
						<ValueRow label={t("inviteExpires")} value={formatTime(link.expiresAt, UNTIL)} />
						{by === undefined ? null : <ValueRow label={t("inviteBy")} value={by} />}
						{link.group === null ? null : <ValueRow label={t("inviteJoins")} value={link.group.name} />}
					</RowList>
					<ErrorLine text={listed.kind === "failed" ? listed.error : undefined} />
					{people === undefined || people.length === 0 ? null : (
						<>
							<RowHeading>{t("inviteCame")}</RowHeading>
							<RowList data={{ "data-gd-settings-invite-people": "" }}>
								{people.map((each) => (
									<ValueRow
										href={
											each.opens ? links.href({ kind: "person", workspace, person: each.person }) : undefined
										}
										key={each.person}
										label={each.name}
									/>
								))}
							</RowList>
						</>
					)}
					{share === undefined ? null : (
						<RowList>
							<ActionRow
								danger
								data={{ "data-gd-settings-invite-revoke": "" }}
								label={t("inviteRevokeOpen")}
								onChoose={() => setRevoking(true)}
							/>
						</RowList>
					)}
					{revoking && share !== undefined && people !== undefined ? (
						<ConfirmSheet
							act={t("inviteRevoke")}
							data={{ "data-gd-settings-confirm-revoke": "" }}
							onClose={() => setRevoking(false)}
							onConfirm={async (ctx) => {
								await share.revokeInvite(
									{ invite: link.invite, removePeople: people.length > 0 && remove },
									ctx,
								);
							}}
							text={t("inviteRevokeText")}
							title={t("inviteRevokeTitle", name)}
						>
							{people.length === 0 ? null : (
								<>
									<RowList>
										<CheckRow
											checked={remove}
											label={t("inviteRevokePeople", people.length)}
											onChange={setRemove}
										/>
									</RowList>
									{remove && stay.length > 0 ? <RowNote>{t("inviteRevokeStays", stay)}</RowNote> : null}
									{remove && go.length > 0 ? <RowNote>{t("inviteRevokeGoes", go)}</RowNote> : null}
								</>
							)}
						</ConfirmSheet>
					) : null}
				</>
			)}
		</RowSheet>
	);
}

/** `url` as the server answered it: relative where the Pi has no public address, so completed with the page's own. */
function Address({ url }: { readonly url: string }) {
	const { t } = useMessages(messages);
	const absolute = new URL(url, location.origin);
	return (
		<>
			<div className={styles.address} data-gd-settings-invite-address="">
				<Input aria-label={t("inviteTitle")} data-gd-settings-invite-url="" readOnly value={absolute.href} />
				<CopyButton data-gd-settings-invite-copy="" value={absolute.href}>
					{t("inviteCopy")}
				</CopyButton>
			</div>
			{!URL.canParse(url) && isLoopback(absolute) ? (
				<RowNote>
					<span data-gd-settings-invite-local="">{t("inviteLocal")}</span>
				</RowNote>
			) : null}
		</>
	);
}

/** Closes the sheet once its link is gone (an effect: the sheet's close is a history step). */
function Gone({ gone, close }: { readonly gone: boolean; readonly close: () => void }) {
	useEffect(() => {
		if (gone) close();
	}, [gone, close]);
	return null;
}
