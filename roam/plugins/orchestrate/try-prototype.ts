// A prototype's page in a browser without a window, for a designer that has no shell: what it looks like, what its
// console says, and what a script finds in it.
import { arr, bool, described, int, invalid, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";

const TIMEOUT_S = 60;
const LINES_MAX = 100;
const SAID = "prototype-answer:";
/** Prints the first of these that the machine has. */
const BROWSER = `for each in "$CHROMIUM_BIN" google-chrome google-chrome-stable chromium chromium-browser microsoft-edge /opt/google/chrome/chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; do command -v "$each" && exit; done; exit 1`;

/** Runs `code` in the page once its direction is drawn, and says in its console what that returned. */
const runner = (code: string) => `<script>addEventListener("load", async () => {
	await new Promise((drawn) => setTimeout(drawn, 500));
	try {
		const run = Object.getPrototypeOf(async () => {}).constructor(${JSON.stringify(code).replaceAll("<", "\\u003c")});
		console.log(${JSON.stringify(SAID)} + JSON.stringify((await run()) ?? null));
	} catch (error) { console.error(String(error)); }
});</script>`;

/** The name, the trade-offs and the picker give up their room too: the page may have measured them, and does so again on a resize. */
const ALONE =
	'<style>#prototype-chrome{display:none!important}</style><script>dispatchEvent(new Event("resize"))</script>';

/** A window can't be as narrow as a phone, so the page stands in a frame of the size asked for. */
const framed = (page: string, width: number, height: number) =>
	`<!doctype html><style>body{margin:0}iframe{border:0;display:block;width:${width}px;height:${height}px}</style><iframe src="${page}"></iframe>`;

export const tryPrototype = () =>
	defineTool({
		name: "try-prototype",
		description:
			"Opens a page of make-prototype (its `path`) in a browser without a window, and answers `screenshot`, a PNG to " +
			"look at with `read`, and `console`, what it wrote there. `direction`: which one is open, 1 when left out. " +
			"`width` and `height`: 1440 by 900 when left out; a phone is 390 by 844, and the picture has that size. " +
			"`alone: true` leaves out the picker and the lines above the direction, so that it fills the whole frame as in " +
			"the product: for a picture to compare built work with. `script`, the body of an async " +
			"function, runs in the page before the picture is taken, and `answer` is the JSON of what it returns: press " +
			"controls and keys in it, as in `document.querySelector('#prototype-root button').click()`.",
		parameters: obj({
			path: described(str({ min: 1 }), "A full path"),
			direction: opt(int({ min: 1, max: 5 })),
			width: opt(int({ min: 320, max: 2560 })),
			height: opt(int({ min: 320, max: 2560 })),
			alone: opt(bool()),
			script: opt(str()),
		}),
		structuredOutputSchema: obj({ screenshot: str(), console: arr(str()), answer: opt(str()) }),
		execute: async ({ path, direction = 1, width = 1440, height = 900, alone = false, script }, { env }, context) => {
			if (env === undefined) throw invalid("args", "orchestrate: your conversation works on no machine");
			const html = await env.readTextFile(path, context);
			if (!html.ok) throw html.error;
			let output = "";
			const run = async (command: string | readonly string[]) => {
				output = "";
				const ran = await env.exec(
					command,
					{
						cwd: env.cwd,
						timeout: TIMEOUT_S,
						onOutput: (text) => {
							output += text;
						},
					},
					context,
				);
				if (!ran.ok) throw ran.error;
				return ran.value.exitCode;
			};
			if ((await run(BROWSER)) !== 0)
				throw invalid(
					"args",
					"orchestrate: this machine has no Chrome or Chromium; say in your answer what was not tried",
				);
			const browser = output.trim();
			const folder = await env.createTempDir("prototype-try-", context);
			if (!folder.ok) throw folder.error;
			const at = (name: string) => `${folder.value}/${name}`;
			const files = {
				"page.html": html.value + (alone ? ALONE : "") + (script === undefined ? "" : runner(script)),
				"frame.html": framed(`page.html?v=${direction}`, width, height),
			};
			for (const [name, text] of Object.entries(files)) {
				const written = await env.writeFile(at(name), text, context);
				if (!written.ok) throw written.error;
			}
			const exitCode = await run([
				browser,
				"--headless=new",
				"--no-first-run",
				"--hide-scrollbars",
				"--enable-logging=stderr",
				"--virtual-time-budget=10000",
				`--user-data-dir=${at("profile")}`,
				`--window-size=${width},${height}`,
				`--screenshot=${at("page.png")}`,
				`file://${at("frame.html")}`,
			]);
			await env.remove(at("profile"), { recursive: true, force: true }, context);
			if (exitCode !== 0) throw invalid("args", `orchestrate: the browser stopped: ${output.slice(-1_000)}`);
			const said = [...output.matchAll(/:CONSOLE[^\]]*\] "([\s\S]*?)", source: /g)].map(([, text]) => text!);
			const answer = said.find((line) => line.startsWith(SAID))?.slice(SAID.length);
			return answered({
				screenshot: at("page.png"),
				console: said.filter((line) => !line.startsWith(SAID)).slice(0, LINES_MAX),
				...(answer === undefined ? {} : { answer }),
			});
		},
	});
