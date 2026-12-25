// What Google's refusals look like. agy can write one only into its log and still end the turn as if all was well
// (antigravity-cli issue 2514), so the log is read too.

/** `policy`: waiting does not mend it; `quota`: the plan's limit; `busy`: too many requests, for whatever reason. */
export type Refusal = "policy" | "quota" | "busy";

const POLICY =
	/PERMISSION_DENIED|PermissionDenied|SUBSCRIPTION_REQUIRED|VALIDATION_REQUIRED|ACCOUNT_(?:SUSPENDED|DISABLED)|TOS_VIOLATION|[Tt]erms of [Ss]ervice/;
const FORBIDDEN = /HTTP[ /]*403|\b(?:code|status(?: code)?)"?[ :=]*403\b|\b403 Forbidden/;
const GOOGLE = /googleapis|cloudcode|transport error/i;
const LIMITED = /HTTP[ /]*429|\b(?:code|status(?: code)?)"?[ :=]*429\b|RESOURCE_EXHAUSTED|ResourceExhausted/;
const QUOTA = /quota (?:reached|exceeded|will reset)|exhausted your|QUOTA_EXHAUSTED/i;

/** `line` is of agy's log, where a page its web tool could not open also leaves a 403. */
export function refusalInLog(line: string): Refusal | undefined {
	return FORBIDDEN.test(line) && !POLICY.test(line) && !GOOGLE.test(line) ? undefined : refusalIn(line);
}

function refusalIn(line: string): Refusal | undefined {
	if (POLICY.test(line) || FORBIDDEN.test(line)) return "policy";
	if (!LIMITED.test(line)) return undefined;
	return QUOTA.test(line) ? "quota" : "busy";
}

/** agy's own error codes over ACP. */
export function refusalOf({ code, message }: { readonly code: number; readonly message: string }): Refusal | undefined {
	const said = code === 403 ? "policy" : refusalIn(message);
	if (said === "policy") return said;
	if (code === -32003) return "quota";
	return code === 429 || code === -31001 || code === -32004 ? (said ?? "busy") : said;
}

/** The words of `line` a person may read: no address, no token, no link. */
export function plainReason(line: string): string {
	return line
		.replace(/^[IWEF]\d{4} \S+(?: +\d+)? [\w.-]+:\d+\] /, "")
		.replace(/https?:\/\/\S+/g, "")
		.replace(/[\w.%+-]+@[\w-]+\.[\w.-]+/g, "")
		.replace(/\b(?:ya29|Bearer)\S*(?: \S+)?/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 300);
}
