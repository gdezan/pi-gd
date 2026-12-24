// The suggested next prompt as grey text in the empty composer; it also handles the
// Regenerate session name command for its session.
//
// A composer part gets no say in the field's placeholder, so the suggestion is an attribute on the field's text
// (`[data-message]`) that `next-prompt.module.css` draws in the placeholder's place. Without those marks nothing shows
// and the composer works as ever. The part sits below the box and puts its button in the field: a phone shows two
// parts beside Send and mounts the rest only while its More is open.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { createPortal, plugin, useCommand, useHeld, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { SessionText } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./next-prompt.module.css";
import { RegenerateName, RegeneratePage } from "./regenerate-name.tsx";

/** The answer whose suggestion the person dismissed or sent over, by session. */
const Dismissed = plugin("gdezan.text-generator").pageSlot<number>("dismissed", { initial: 0 });

const READ = ["suggestion"] as const;

export function NextPrompt(props: ComposerButtonProps) {
	const { session } = props.where;
	return session === undefined ? null : <InSession {...props} session={session} />;
}

function InSession({ where, insert, focus, session }: ComposerButtonProps & { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionText, { session }, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const [dismissed, dismiss] = usePageSlot(Dismissed, session);
	const found = held?.data.suggestion ?? undefined;
	const suggestion =
		found !== undefined && found.conversation === where.conversation && found.answer !== dismissed
			? found
			: undefined;
	const text = suggestion?.text;
	const answer = suggestion?.answer;
	const [field, setField] = useState<HTMLElement>();
	const button = useRef<HTMLButtonElement>(null);
	const latest = useRef({ insert, focus });
	latest.current = { insert, focus };

	useCommand(
		RegenerateName,
		held?.can.configure === undefined ? undefined : () => ({ page: <RegeneratePage held={held} /> }),
	);

	const label = text === undefined ? undefined : t("suggested", text);
	useEffect(() => {
		const prompt = field?.querySelector<HTMLElement>("[data-message]");
		if (!field || !prompt || text === undefined || answer === undefined || label === undefined) return;
		prompt.setAttribute("data-next-prompt", text);
		prompt.setAttribute("aria-description", label);
		const onKey = (event: KeyboardEvent) => {
			if (event.isComposing || event.defaultPrevented) return;
			const plain = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
			if (!prompt.hasAttribute("data-empty")) {
				if (event.key === "Enter" && plain) dismiss(answer);
				return;
			}
			if (!plain || getComputedStyle(button.current!).display === "none") return;
			if (event.key === "Tab") latest.current.insert(text);
			else if (event.key === "Escape") dismiss(answer);
			else return;
			event.preventDefault();
			event.stopPropagation();
		};
		const onClick = (event: MouseEvent) => {
			if ((event.target as Element).closest("[data-composer-send]") !== null) dismiss(answer);
		};
		prompt.addEventListener("keydown", onKey, true);
		field.addEventListener("click", onClick, true);
		return () => {
			prompt.removeAttribute("data-next-prompt");
			prompt.removeAttribute("aria-description");
			prompt.removeEventListener("keydown", onKey, true);
			field.removeEventListener("click", onClick, true);
		};
	}, [field, text, answer, label, dismiss]);

	if (field === undefined) {
		const find = (here: HTMLElement | null) => {
			const box = here?.closest("[data-composer-below]")?.parentElement;
			const found = box?.querySelector<HTMLElement>("[data-composer-field]");
			if (found) setField(found);
		};
		return <span hidden ref={find} />;
	}
	if (text === undefined) return null;
	return createPortal(
		<button
			aria-label={t("useSuggestion")}
			className={styles.accept}
			data-next-prompt-accept=""
			onClick={() => {
				insert(text);
				focus();
			}}
			ref={button}
			tabIndex={-1}
			type="button"
		>
			<span className={styles.key}>{t("tab")}</span>
			<span className={styles.touch}>{t("use")}</span>
		</button>,
		field,
	);
}
