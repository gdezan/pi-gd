// A screen that fails must not take Settings with it: it shows why, and the way back to Pi Roam's own.
import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Component, type ReactNode } from "react";
import { usePiLook } from "../look.tsx";
import { messages } from "../messages.ts";
import styles from "./screen.module.css";

export class Boundary extends Component<{ readonly children: ReactNode }, { readonly error: unknown }> {
	override state: { readonly error: unknown } = { error: undefined };
	static getDerivedStateFromError(error: unknown) {
		return { error };
	}
	override render() {
		return this.state.error === undefined ? this.props.children : <Failed error={this.state.error} />;
	}
}

function Failed({ error }: { readonly error: unknown }) {
	const { t } = useMessages(messages);
	const held = usePiLook();
	const edit = held?.can.edit;
	const action = useAction(held);
	return (
		<div className={styles.failed} data-gd-settings-failed="">
			<p>{t("screenFailed")}</p>
			<pre>{String(error)}</pre>
			<Button
				data-gd-settings-off=""
				data-gd-solid=""
				disabled={edit === undefined}
				onClick={() => edit && void action.run((ctx) => edit.change({ settings: false }, ctx))}
			>
				{t("screenUsePiRoam")}
			</Button>
			<ErrorLine text={action.error} />
		</div>
	);
}
