// The page a prototype is: one working direction at a time over the whole frame, its name, strength and cost above it,
// and the picker below. The picker is the `prototype` skill's (PICKER.md, https://aiforui.dev/skills/prototype): its
// markup, styles and keys are a specification, the same in every project, so they are never restyled.

export type Direction = {
	readonly name: string;
	/** What it does differently from the others. */
	readonly axis: string;
	readonly wins: string;
	readonly costs: string;
	/** Markup with its styles and scripts inline. */
	readonly html: string;
};

export type PrototypePage = {
	readonly title: string;
	readonly directions: readonly Direction[];
	readonly picker: "bottom" | "top";
	/** A direction has an entrance worth seeing again. */
	readonly replay: boolean;
};

export function prototypePage({ title, directions, picker, replay }: PrototypePage): string {
	const items = directions
		.map(({ name }) => `<button class="proto-picker-item" type="button">${escaped(name)}</button>`)
		.join("");
	const again = replay
		? '<span class="proto-picker-divider" aria-hidden="true"></span><button class="proto-picker-item proto-picker-replay" type="button" aria-label="Replay animation (R)">↻</button>'
		: "";
	const chrome = `<style>${PICKER_STYLES}${CHROME_STYLES}</style>
<header aria-live="polite"><p><b data-name></b> <span data-axis></span></p><p><i>Best for</i> <span data-wins></span></p><p><i>Cost</i> <span data-costs></span></p></header>
<div class="over"><nav class="proto-picker" aria-label="Prototype variants"${picker === "top" ? ' data-position="top"' : ""}><span class="proto-picker-highlight" aria-hidden="true"></span>${items}${again}</nav></div>`;
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(title)}</title>
</head>
<body>
<div id="prototype-stage" style="position:fixed!important;inset:0;z-index:0;overflow:hidden!important;contain:layout paint!important"><div id="prototype-root" style="block-size:100%;overflow:auto"></div></div>
<div id="prototype-chrome" style="all:initial"></div>
<script>(${script})(${inScript({ directions, chrome })});</script>
</body>
</html>
`;
}

/**
 * The names of the directions in a page of `prototypePage`, in their places, which its `?v=` opens. Only a page that is
 * what these directions make, to the letter: any other one may name directions that it doesn't have or can't open.
 */
export function directionsIn(html: string): string[] {
	const at = html.indexOf('({"directions":');
	const end = html.indexOf(");</script>", at);
	const title = /<title>(.*?)<\/title>/s.exec(html)?.[1];
	if (at < 0 || end < 0 || title === undefined) return [];
	try {
		const { directions } = JSON.parse(html.slice(at + 1, end)) as Pick<PrototypePage, "directions">;
		const page = { title: title.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))), directions };
		const isOurs = (["bottom", "top"] as const).some((picker) =>
			[false, true].some((replay) => prototypePage({ ...page, picker, replay }) === html),
		);
		return isOurs ? directions.map(({ name }) => name) : [];
	} catch {
		return [];
	}
}

const escaped = (text: string) => text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
/** JSON that no `</script>` or comment in it ends. */
const inScript = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * Only one direction is in the page at a time, so its styles may name `:root` and `body` and reach no other direction. The
 * note and the picker are in a shadow root, out of their reach. A widget may hold no frames, which would do the same.
 */
const script = `({ directions, chrome }) => {
	const stage = document.getElementById("prototype-stage");
	const root = document.getElementById("prototype-root");
	const shadow = document.getElementById("prototype-chrome").attachShadow({ mode: "open" });
	shadow.innerHTML = chrome;
	const note = shadow.querySelector("header");
	const picker = shadow.querySelector(".proto-picker");
	const highlight = picker.querySelector(".proto-picker-highlight");
	const items = [...picker.querySelectorAll(".proto-picker-item:not(.proto-picker-replay)")];
	const pi = globalThis.pi;
	const AsyncFunction = (async () => {}).constructor;
	let current = 0;
	let frame;
	let life = new AbortController();
	let chosen = false;
	let used = false;

	const isField = (target) => /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
	const fit = () => {
		stage.style.top = note.offsetHeight + "px";
		shadow.querySelector(".over").style.top = note.offsetHeight + "px";
		const { offsetWidth, offsetLeft } = items[current];
		highlight.style.width = offsetWidth + "px";
		highlight.style.transform = "translateX(" + offsetLeft + "px)";
	};
	const mount = () => {
		used = false;
		life.abort();
		life = new AbortController();
		const { signal } = life;
		root.replaceChildren();
		cancelAnimationFrame(frame);
		// Clear first, render next frame, so entrance animations run again.
		frame = requestAnimationFrame(() => {
			root.innerHTML = directions[current].html;
			root.scrollTo(0, 0);
			for (const each of root.querySelectorAll("script")) {
				if (each.type !== "" && each.type !== "text/javascript") continue;
				each.remove();
				new AsyncFunction("root", "signal", each.textContent)(root, signal).catch((error) => console.error(error));
			}
		});
	};
	const show = (at) => {
		current = at;
		const { name, axis, wins, costs } = directions[at];
		for (const [key, text] of Object.entries({ name, axis, wins, costs })) note.querySelector("[data-" + key + "]").textContent = text;
		items.forEach((item, index) => {
			item.toggleAttribute("data-active", index === at);
			if (index === at) item.setAttribute("aria-current", "true");
			else item.removeAttribute("aria-current");
		});
		fit();
		mount();
	};
	// A widget's address is good for one load, so there its state keeps what each person had open.
	const kept = () => "shown:" + pi.presence.me?.person;
	const choose = (at) => {
		chosen = true;
		show(at);
		if (pi !== undefined) {
			pi.state.change((draft) => { draft[kept()] = directions[at].name; }).catch(() => {});
			return;
		}
		const url = new URL(location.href);
		url.searchParams.set("v", String(at + 1));
		history.replaceState(null, "", url);
	};
	items.forEach((item, at) => item.addEventListener("click", () => choose(at)));
	const again = picker.querySelector(".proto-picker-replay");
	again?.addEventListener("click", mount);
	new ResizeObserver(fit).observe(note);
	addEventListener("resize", fit);
	addEventListener("keydown", (event) => {
		const [target] = event.composedPath();
		if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
		if (isField(target)) return;
		const number = Number(event.key);
		if (number >= 1 && number <= directions.length) choose(number - 1);
		else if (event.key === "ArrowRight") choose((current + 1) % directions.length);
		else if (event.key === "ArrowLeft") choose((current - 1 + directions.length) % directions.length);
		else if ((event.key === "r" || event.key === "R") && again !== null) mount();
	});

	// A direction that opens with its text field focused would keep the picker's keys, so a field waits for the person.
	for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => { used = true; }, true);
	document.addEventListener("focusin", ({ target }) => {
		if (!used && isField(target)) target.blur();
	});

	// What a direction leaves running ends with it.
	for (const target of [window, document]) {
		const add = target.addEventListener;
		target.addEventListener = (type, listener, options) =>
			add.call(target, type, listener, { signal: life.signal, ...(typeof options === "object" ? options : { capture: options === true }) });
	}
	for (const name of ["setTimeout", "setInterval"]) {
		const start = window[name];
		window[name] = (...args) => {
			const id = start(...args);
			life.signal.addEventListener("abort", () => clearTimeout(id));
			return id;
		};
	}

	const asked = Number(new URLSearchParams(location.search).get("v"));
	show(asked >= 1 && asked <= directions.length ? asked - 1 : 0);
	requestAnimationFrame(() => requestAnimationFrame(() => picker.setAttribute("data-ready", "")));
	if (pi !== undefined) {
		const stop = pi.presence.watch((people) => {
			if (!people.some(({ me }) => me)) return;
			queueMicrotask(() => stop());
			pi.state.get().then((state) => {
				const at = directions.findIndex(({ name }) => name === state[kept()]);
				if (!chosen && at > 0) show(at);
			});
		});
	}
}`;

/** Verbatim from PICKER.md. */
const PICKER_STYLES = `
.proto-picker {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147483647;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: 999px;
  background: rgba(10, 10, 10, 0.82);
  -webkit-backdrop-filter: blur(12px) saturate(1.4);
  backdrop-filter: blur(12px) saturate(1.4);
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.08) inset,
    0 8px 24px rgba(0, 0, 0, 0.24),
    0 2px 6px rgba(0, 0, 0, 0.12);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 13px;
  line-height: 1;
  -webkit-font-smoothing: antialiased;
  user-select: none;
  -webkit-user-select: none;
}

.proto-picker-highlight {
  position: absolute;
  top: 4px;
  left: 0;
  height: 28px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
}

.proto-picker[data-ready] .proto-picker-highlight {
  transition:
    transform 250ms cubic-bezier(0.23, 1, 0.32, 1),
    width 250ms cubic-bezier(0.23, 1, 0.32, 1);
}

@media (prefers-reduced-motion: reduce) {
  .proto-picker[data-ready] .proto-picker-highlight { transition: none; }
}

.proto-picker-item {
  position: relative;
  display: flex;
  align-items: center;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: rgba(255, 255, 255, 0.55);
  font: inherit;
  cursor: pointer;
  transition:
    color 150ms ease-out,
    transform 160ms cubic-bezier(0.23, 1, 0.32, 1);
}

@media (hover: hover) and (pointer: fine) {
  .proto-picker-item:hover {
    color: rgba(255, 255, 255, 0.85);
  }
}

.proto-picker-item:active {
  transform: scale(0.97);
}

.proto-picker-item:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.4);
  outline-offset: 2px;
}

.proto-picker-item[data-active] {
  color: #fff;
}

.proto-picker-divider {
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: rgba(255, 255, 255, 0.12);
}

.proto-picker-replay {
  padding: 0 10px;
  font-size: 14px;
}

.proto-picker[data-position="top"] {
  bottom: auto;
  top: 24px;
}
`;

/** `.over` holds the picker over the direction alone. A finger's targets grow to 44 px, which nobody sees. */
const CHROME_STYLES = `
header {
  position: fixed;
  inset: 0 0 auto;
  z-index: 2147483647;
  display: flex;
  flex-wrap: wrap;
  gap: 2px 20px;
  box-sizing: border-box;
  padding: 8px 16px;
  background: #0a0a0a;
  color: rgba(255, 255, 255, 0.85);
  font: 13px/18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

header p { margin: 0; }
header b { color: #fff; font-weight: 600; }
header i, header [data-axis] { color: rgba(255, 255, 255, 0.62); font-style: normal; }

.over {
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  contain: layout;
  pointer-events: none;
}

.proto-picker { pointer-events: auto; }
.proto-picker-item { white-space: nowrap; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }

@media (pointer: coarse) {
  .proto-picker-item::before { content: ""; position: absolute; inset: -8px -1px; }
}

@media (max-width: 480px) {
  header p { flex: 1 0 100%; }
}
`;
