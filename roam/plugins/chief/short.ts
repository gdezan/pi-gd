/** On one line and short: the index and the live view name things, the tools give them whole. */
export const short = (text: string, max = 200) => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
