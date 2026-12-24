const OUTLINE =
	"m352-293 128-76 129 76-34-144 111-95-147-13-59-137-59 137-147 13 112 95-34 144ZM243-144l63-266L96-589l276-24 108-251 108 252 276 23-210 179 63 266-237-141-237 141Zm237-333Z";
const FILLED = "m243-144 63-266L96-589l276-24 108-251 108 252 276 23-210 179 63 266-237-141-237 141Z";

/** Material's star, which Pi Roam's icons don't include. */
export function StarIcon({ filled }: { readonly filled: boolean }) {
	return (
		<svg aria-hidden="true" fill="currentColor" viewBox="0 -960 960 960">
			<path d={filled ? FILLED : OUTLINE} />
		</svg>
	);
}
