import { RowNote, useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";

export function FavoriteModelsSettings() {
	const { t } = useMessages(messages);
	return <RowNote>{t("note")}</RowNote>;
}
