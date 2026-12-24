// The text side of cloning: which remotes are one repository, what git may be given, and what people read.
import assert from "node:assert/strict";
import { it } from "node:test";
import { failureText, mayClone, overProtocol, progressOf, refusalOf, repositoryKey, withoutLogin } from "../remote.ts";

/** Each row is what goes in and what must come out, so a failure shows every wrong row at once. */
const table = <In extends readonly unknown[], Out>(
	rows: readonly (readonly [...In, Out])[],
	call: (...args: In) => Out,
) =>
	assert.deepEqual(
		rows.map((row) => [...(row.slice(0, -1) as unknown as In), call(...(row.slice(0, -1) as unknown as In))]),
		rows,
	);

it("tells one repository by its key, however its remote is written", () => {
	table<[string], string | undefined>(
		[
			["git@github.com:T3Tools/T3Code.git", "github.com/t3tools/t3code"],
			["https://github.com/T3Tools/T3Code.git?view=compact", "github.com/t3tools/t3code"],
			["https://github.com/T3Tools/T3Code.git#section", "github.com/t3tools/t3code"],
			["ssh://git@github.com/T3Tools/T3Code", "github.com/t3tools/t3code"],
			["ssh://git@gitlab.company.com:2222/team/project.git", "gitlab.company.com/team/project"],
			["https://gitlab.company.com:8443/team/project.git", "gitlab.company.com/team/project"],
			["https://deploy:tok@git.example.com/Repo.git", "https://git.example.com/repo"],
			["ssh://git:tok@git.example.com:2222/repo.git", "ssh://git@git.example.com:2222/repo"],
			["git@gitlab.com:T3Tools/platform/T3Code.git", "gitlab.com/t3tools/platform/t3code"],
			["https://code.example.test/team/%C3%84pp.git", "code.example.test/team/%c3%a4pp"],
			["git@code.example.test:team/Äpp.git", "code.example.test/team/%c3%a4pp"],
			["git@gitlab.bücher.de:grp/proj.git", "gitlab.xn--bcher-kva.de/grp/proj"],
			["ssh://gitlab.bücher.de/grp/proj", "gitlab.xn--bcher-kva.de/grp/proj"],
			["git@code.example.test:owner/repo.git.git", "code.example.test/owner/repo.git"],
			["git@[::1]:team/repo", "[::1]/team/repo"],
			["ssh://git@ssh.github.com:443/Owner/Repo.git", "github.com/owner/repo"],
			["git@altssh.gitlab.com:group/repo.git", "gitlab.com/group/repo"],
			["git@ssh.bitbucket.org:team/repo.git", "bitbucket.org/team/repo"],
			["ssh://git@altssh.bitbucket.org:443/team/repo.git", "bitbucket.org/team/repo"],
			["git@ssh.dev.azure.com:v3/Org/Project/Repo", "dev.azure.com/org/project/_git/repo"],
			["https://dev.azure.com/Org/Project/_git/Repo", "dev.azure.com/org/project/_git/repo"],
			["Org@vs-ssh.visualstudio.com:v3/Org/Project/Repo", "org.visualstudio.com/project/_git/repo"],
			["git@myserver:Repo.git", "git@myserver:repo"],
			["/srv/git/Repo.git", undefined],
			["C:\\src\\repo.git", undefined],
			["file:///srv/git/repo.git", undefined],
			["ext::sh -c id", undefined],
			["", undefined],
		],
		repositoryKey,
	);
});

it("writes the same repository over the other protocol, or not at all", () => {
	table<[string, "ssh" | "https"], string | undefined>(
		[
			["git@github.com:pingdotgg/t3code.git", "https", "https://github.com/pingdotgg/t3code.git"],
			["https://github.com/pingdotgg/t3code.git", "ssh", "git@github.com:pingdotgg/t3code.git"],
			["ssh://git@gitlab.com/group/sub/repo.git", "https", "https://gitlab.com/group/sub/repo.git"],
			["https://token@github.com/a/b.git", "https", "https://token@github.com/a/b.git"],
			["https://token@github.com/a/b.git", "ssh", "git@github.com:a/b.git"],
			["ssh://git@ssh.github.com/a/b.git", "https", "https://github.com/a/b.git"],
			["git@altssh.gitlab.com:a/b.git", "https", "https://gitlab.com/a/b.git"],
			["https://bitbucket.org/w/repo.git", "ssh", "git@ssh.bitbucket.org:w/repo.git"],
			["git@ssh.bitbucket.org:w/repo.git", "https", "https://bitbucket.org/w/repo.git"],
			["git@ssh.dev.azure.com:v3/F/P/r/", "https", "https://dev.azure.com/F/P/_git/r"],
			["https://F@dev.azure.com/F/P/_git/r", "ssh", "git@ssh.dev.azure.com:v3/F/P/r"],
			["https://dev.azure.com/F/_git/My", "ssh", "git@ssh.dev.azure.com:v3/F/My/My"],
			["https://F.visualstudio.com/DefaultCollection/P/_git/r", "ssh", "F@vs-ssh.visualstudio.com:v3/F/P/r"],
			["F@vs-ssh.visualstudio.com:v3/F/P/r", "https", "https://F.visualstudio.com/P/_git/r"],
			["git@[2001:db8::1]:org/repo.git", "https", "https://[2001:db8::1]/org/repo.git"],
			["https://[2001:db8::1]/org/repo.git", "ssh", "git@[2001:db8::1]:org/repo.git"],
			["git@host.example:team/repo#1?.git", "https", "https://host.example/team/repo%231%3F.git"],
			["https://host.example/team/repo%2520name.git", "ssh", "git@host.example:team/repo%20name.git"],
			["ssh://git@host.example/team/my spec#100%.git", "https", "https://host.example/team/my%20spec%23100%25.git"],
			["ssh://git@host.example:2222/a/b.git", "https", undefined],
			["git@host.example:/srv/repo.git", "https", undefined],
			["https://host.example/a/b.git?token=1", "ssh", undefined],
			["https://dev.azure.com/F/P/r", "ssh", undefined],
			["C:/repos/project.git", "https", undefined],
		],
		overProtocol,
	);
});

it("gives git only an https or ssh address that can't be read as an option or a command", () => {
	table<[string], boolean>(
		[
			["https://github.com/a/b.git", true],
			["ssh://git@github.com:2222/a/b.git", true],
			["git@github.com:a/b.git", true],
			["work-github:a/b", true],
			["git@[2001:db8::1]:a/b.git", true],
			["[2001:db8::1]:a/b.git", true],
			["--upload-pack=touch /tmp/x", false],
			["-oProxyCommand=id:repo", false],
			["git@-oProxyCommand=id:repo", false],
			["git@host:-repo", false],
			["ssh://-oProxyCommand=id/repo", false],
			["ssh://-x@host/repo", false],
			["ssh://%2DoProxyCommand=id/repo", false],
			["ext::sh -c id", false],
			[" ext::sh -c id", false],
			["git@[-oProxyCommand=id]:repo", false],
			["fd::17/foo", false],
			["helper::https://host/a/b", false],
			["file:///etc/passwd", false],
			["file://host/share/repo", false],
			["http://github.com/a/b.git", false],
			["git://github.com/a/b.git", false],
			["/srv/git/repo.git", false],
			["../repo", false],
			["C:\\src\\repo", false],
			["c:repo", false],
			["https://github.com/a/b\nssh://x/y", false],
			["https://github.com/a/b.git?access_token=s3cret", false],
			["https://github.com/a/b.git#access_token=s3cret", false],
			["ssh://git@host/a/b.git?token=s3cret", false],
			["git@host:a/b.git?token=s3cret", false],
			["git@host:a/b#1.git", false],
			["", false],
		],
		mayClone,
	);
});

it("drops the login from a URL and keeps an ssh user", () => {
	table<[string], string>(
		[
			["https://user:pa@ss@git.example.com/repo.git?token=1", "https://git.example.com/repo.git"],
			["  https://user:secret@git.example.com/repo.git", "https://git.example.com/repo.git"],
			["https://user:pa#ss@git.example.com/repo.git", "https://git.example.com/repo.git"],
			["ftp://user:pa?ss@git.example.com/repo.git", "ftp://git.example.com/repo.git"],
			["notssh://token@git.example.com/repo.git", "notssh://git.example.com/repo.git"],
			["ssh://git@git.example.com/repo.git", "ssh://git@git.example.com/repo.git"],
			["ssh://git:pa?ss@git.example.com:2222/repo.git", "ssh://git@git.example.com:2222/repo.git"],
			["ssh://git:secret@git.example.com/repo.git?token=1", "ssh://git@git.example.com/repo.git"],
			["https://git.example.com/repo.git#access_token=s3cret", "https://git.example.com/repo.git"],
			["ssh://git@git.example.com/repo#1.git?token=1", "ssh://git@git.example.com/repo#1.git"],
			["https://user:pa/ss@git.example.com/repo.git", "https://git.example.com/repo.git"],
			["https://user:pa/s?s#@git.example.com/repo.git", "https://git.example.com/repo.git"],
			["ssh://git:pa/ss@git.example.com/repo.git", "ssh://git@git.example.com/repo.git"],
			["https://git.example.com:8443/team/a@b.git", "https://git.example.com:8443/team/a@b.git"],
			["https://git.example.com/team/a@b.git", "https://git.example.com/team/a@b.git"],
			["git+ssh://git:secret@git.example.com/repo.git", "git+ssh://git@git.example.com/repo.git"],
			["git@git.example.com:team/repo.git", "git@git.example.com:team/repo.git"],
			["helper::https://user:secret@git.example.com/repo.git", "helper::https://git.example.com/repo.git"],
		],
		withoutLogin,
	);
});

it("reads git's progress lines and no others", () => {
	table<[string], ReturnType<typeof progressOf>>(
		[
			["remote: Enumerating objects: 7, done.", { stage: "counting", percent: null, detail: "" }],
			["remote: Counting objects:  50% (1/2)", { stage: "counting", percent: 50, detail: "" }],
			["remote: Compressing objects: 100% (2/2), done.   ", { stage: "counting", percent: 100, detail: "" }],
			[
				"Receiving objects:  40% (4/10), 1.00 MiB | 2.00 MiB/s",
				{ stage: "receiving", percent: 40, detail: "1.00 MiB | 2.00 MiB/s" },
			],
			[
				"Receiving objects: 100% (10/10), 2.50 MiB | 2.00 MiB/s, done.",
				{ stage: "receiving", percent: 100, detail: "2.50 MiB | 2.00 MiB/s" },
			],
			["Resolving deltas: 100% (3/3), done.", { stage: "resolving", percent: 100, detail: "" }],
			["Updating files:  10% (1/10)", { stage: "checkout", percent: 10, detail: "" }],
			["Filtering content:  50% (1/2), 4 MiB", { stage: "checkout", percent: 50, detail: "4 MiB" }],
			[
				"Receiving objects:  10% (1/10), 12 bytes | 1 bytes/s",
				{ stage: "receiving", percent: 10, detail: "12 bytes | 1 bytes/s" },
			],
			["Filtering content:  50% (1/2), https://u:s3cret@host/a", { stage: "checkout", percent: 50, detail: "" }],
			["Receiving objects: 40% (4/10) and more", { stage: "receiving", percent: null, detail: "" }],
			["Cloning into 'repo'...", undefined],
			["remote: Total 7 (delta 0), reused 0 (delta 0)", undefined],
			["fatal: early EOF", undefined],
			["", undefined],
		],
		progressOf,
	);
});

it("tells a failed clone in git's last words, without progress or logins", () => {
	const at = "https://github.com/octocat/t3code.git";
	table<[string], string>(
		[
			[
				"Cloning into 'repo'...\nReceiving objects:  40% (4/10)\rReceiving objects: 100% (10/10), done.\n" +
					"fatal: early EOF\nfatal: unable to access 'https://user:s3c@ret@github.com/octocat/t3code.git/': could not resolve host\n",
				`fatal: early EOF\nfatal: unable to access '${at}/': could not resolve host`,
			],
			["one\r\ntwo\r\nthree\r\nfour\r\nfive\r\n", "two\nthree\nfour\nfive"],
			[`fatal: unable to access '${at}?access_token=s3'cret/': no`, `fatal: unable to access '${at}': no`],
			[`fatal: unable to access '${at}?access_token=s3"cret': no`, `fatal: unable to access '${at}': no`],
			[`fatal: ${at}?access_token=s3cret not valid`, `fatal: ${at} not valid`],
			[`fatal: ${at}#access_token=s3cret not valid`, `fatal: ${at} not valid`],
			...["pa#ss", "pa/ss", "pa?ss", "pa/s?s#"].map(
				(password) =>
					[
						`fatal: unable to access 'https://user:${password}@github.com/a/b.git/': no`,
						"fatal: unable to access 'https://github.com/a/b.git/': no",
					] as const,
			),
			["Cloning into 'repo'...\n", "The repository could not be cloned."],
			[`${"x".repeat(999)}😀 tail`, "x".repeat(999)],
		],
		failureText,
	);
});

it("tells why git refused, also when SSH never reached the host", () => {
	table<[string], ReturnType<typeof refusalOf>>(
		[
			["ssh: connect to host github.com port 22: Connection refused\n", "unreachable"],
			["ssh: connect to host github.com port 22: Connection timed out\n", "unreachable"],
			["ssh: connect to host github.com port 22: Network is unreachable\n", "unreachable"],
			["ssh: Could not resolve hostname github.com: Name or service not known\n", "unreachable"],
			["git@github.com: Permission denied (publickey).\n", "login"],
			["Host key verification failed.\n", "host-key"],
			["remote: ssh: connect to host elsewhere port 22: Connection refused\n", undefined],
			["fatal: unable to access 'https://host/a': Could not resolve host: host\n", undefined],
		],
		refusalOf,
	);
});
