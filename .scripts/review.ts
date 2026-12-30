import { type SpawnSyncOptions, spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { exit } from "node:process";

const heading = "## Review, round ";

type PullRequest = {
	number: number;
	title: string;
	body: string;
	headRefName: string;
	headRefOid: string;
	createdAt: string;
	isCrossRepository: boolean;
};

function fail(message: string): never {
	console.error(message);
	exit(1);
}

function run(program: string, args: string[], options: SpawnSyncOptions = {}) {
	const result = spawnSync(program, args, {
		stdio: ["ignore", "pipe", "inherit"],
		maxBuffer: 64 * 1024 * 1024,
		...options,
		encoding: "utf8",
	});
	if (result.error || result.status !== 0)
		fail(
			`${program} ${args[0]} failed: ${result.error?.message ?? `exit ${result.status ?? result.signal}`}`,
		);
	return result.stdout;
}

const root = dirname(
	run("git", [
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir",
	]).trim(),
);

let command: unknown;
let stream: unknown;
try {
	({ command, stream } = JSON.parse(
		readFileSync(join(root, "reviewer.json"), "utf8"),
	));
} catch {
	fail("Could not read reviewer.json");
}
if (
	!Array.isArray(command) ||
	!command.every((part) => typeof part === "string") ||
	command.join("\0").split("{prompt_file}").length !== 2
)
	fail(
		"reviewer.json needs a command array of strings with {prompt_file} exactly once",
	);
if (stream !== undefined && stream !== "grok")
	fail('reviewer.json stream must be "grok" or absent');

const waiting: PullRequest[] = JSON.parse(
	run("gh", [
		"pr",
		"list",
		"--state",
		"open",
		"--base",
		"main",
		"--label",
		"CI: Review",
		"--limit",
		"200",
		"--json",
		"number,title,body,headRefName,headRefOid,createdAt,isCrossRepository",
	]),
);
const pr = waiting
	.filter((item) => !item.isCrossRepository)
	.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
if (!pr) {
	console.log("No pull requests are waiting for review.");
	exit(0);
}
const number = String(pr.number);

const { comments }: { comments: { body: string }[] } = JSON.parse(
	run("gh", ["pr", "view", number, "--json", "comments"]),
);
const round =
	comments.filter((comment) => comment.body.startsWith(heading)).length + 1;

run("git", ["fetch", "origin", pr.headRefName]);
if (run("git", ["rev-parse", "FETCH_HEAD"]).trim() !== pr.headRefOid)
	fail(`Pull request #${number} moved, run again`);

const folder = join(root, ".worktrees", `review-${number}`);
const remove = ["worktree", "remove", "--force", folder];
if (existsSync(folder)) run("git", remove);
run("git", ["worktree", "add", "--detach", folder, "FETCH_HEAD"]);

let temporary = "";
process.on("exit", () => {
	spawnSync("git", remove);
	if (temporary) rmSync(temporary, { recursive: true, force: true });
});

if (existsSync(join(folder, "package.json")))
	run("npm", ["ci"], { cwd: folder, stdio: "inherit" });

const skill = readFileSync(join(root, ".agents/skills/review/SKILL.md"), "utf8")
	.replace(/^---\n[\s\S]*?\n---\n/, "")
	.split("{{REVIEW_TARGET}}");
if (skill.length !== 2)
	fail("The review skill must hold {{REVIEW_TARGET}} exactly once");
const target = `Pull request #${number}: ${pr.title}
Branch: ${pr.headRefName} at commit ${pr.headRefOid}
Base branch: main
The branch is already checked out in the current folder.

${pr.body || "No description."}`;

temporary = mkdtempSync(join(tmpdir(), "review-"));
const promptFile = join(temporary, "prompt.md");
writeFileSync(
	promptFile,
	`${skill.join(target)}
End your report with one final line that is exactly "VERDICT: READY" or exactly "VERDICT: NOT READY". Use READY only when nothing must be fixed before shipping.
`,
);

const [program, ...args] = command.map((part) =>
	part.replace("{prompt_file}", promptFile),
);
console.log(`Reviewing #${number}: ${pr.title} (round ${round})`);

const started = Date.now();
let text = "";
let thinking = false;

function progress(what: string) {
	const seconds = Math.floor((Date.now() - started) / 1000);
	const rest = String(seconds % 60).padStart(2, "0");
	console.log(`[${Math.floor(seconds / 60)}:${rest}] ${what}`);
}

function describe(tool: string, input: Record<string, unknown> = {}) {
	const value = [
		"command",
		"target_file",
		"pattern",
		"target_directory",
		"url",
		"query",
	]
		.map((key) => input[key])
		.find((item) => typeof item === "string" && item !== "");
	if (typeof value !== "string") return tool;
	const inside = value.startsWith(`${folder}/`)
		? value.slice(folder.length + 1)
		: value;
	return `${tool} ${inside.replace(/\s+/g, " ").slice(0, 100)}`;
}

function read(line: string) {
	let event: {
		type?: unknown;
		data?: unknown;
		toolName?: string;
		rawInput?: Record<string, unknown>;
	} | null;
	try {
		event = JSON.parse(line);
	} catch {
		return;
	}
	if (event?.type === "text" && typeof event.data === "string")
		text += event.data;
	else if (event?.type === "tool_call") {
		text = "";
		thinking = false;
		progress(describe(event.toolName ?? "tool", event.rawInput ?? {}));
	} else if (event?.type === "thought" && !thinking) {
		thinking = true;
		progress("thinking");
	}
}

const report = await new Promise<string>((resolve) => {
	const failed = (reason: string) =>
		fail(`${program} ${args[0]} failed: ${reason}`);
	const child = spawn(program, args, {
		cwd: folder,
		stdio: ["ignore", "pipe", "inherit"],
	});
	const timer = setTimeout(
		() => {
			child.kill("SIGKILL");
			failed("timed out after 45 minutes");
		},
		45 * 60 * 1000,
	);
	let output = "";
	child.stdout.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => {
		output += chunk;
		if (stream !== "grok") return;
		const lines = output.split("\n");
		output = lines.pop() ?? "";
		lines.forEach(read);
	});
	child.on("error", (error) => failed(error.message));
	child.on("close", (status, signal) => {
		clearTimeout(timer);
		if (status !== 0) failed(`exit ${status ?? signal}`);
		if (stream !== "grok") return resolve(output);
		read(output);
		progress("reviewer finished");
		resolve(text);
	});
});

const verdict = report
	.split(/\r?\n/)
	.map((line) => line.trim())
	.filter(Boolean)
	.at(-1);
if (verdict !== "VERDICT: READY" && verdict !== "VERDICT: NOT READY")
	fail("The reviewer's report does not end with a verdict line");
const ready = verdict === "VERDICT: READY";

const comment = join(temporary, "comment.md");
writeFileSync(comment, `${heading}${round}\n\n${report}`);
run("gh", ["pr", "comment", number, "--body-file", comment]);

const labels = ["pr", "edit", number, "--remove-label", "CI: Review"];
if (ready) labels.push("--add-label", "CI: Queue");
else if (round > 1) labels.push("--add-label", "CI: Triage");
run("gh", labels);

console.log(
	ready
		? `#${number}: ready, sent to the queue`
		: round === 1
			? `#${number}: not ready, back to the builder (round 1)`
			: `#${number}: not ready twice, flagged for triage`,
);
