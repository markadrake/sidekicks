import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { argv, exit } from "node:process";

const git = (args: string[]) => spawnSync("git", args, { encoding: "utf8" });

function fail(message: string): never {
	console.error(message);
	exit(1);
}

const branch = argv[2] ?? "";
if (!/^(feature|fix|chore|docs)\/[a-z0-9][a-z0-9-]*$/.test(branch))
	fail(
		"Branch must match ^(feature|fix|chore|docs)/[a-z0-9][a-z0-9-]*$, for example feature/word-count",
	);

const root = dirname(
	execFileSync(
		"git",
		["rev-parse", "--path-format=absolute", "--git-common-dir"],
		{ encoding: "utf8" },
	).trim(),
);

const fetched = git(["fetch", "origin", "main"]);
if (fetched.status !== 0)
	fail(`Could not fetch main from origin: ${fetched.stderr.trim()}`);

const ref = `refs/heads/${branch}`;
if (git(["show-ref", "--verify", "--quiet", ref]).status === 0)
	fail(`Branch ${branch} already exists locally`);

const remote = git(["ls-remote", "--exit-code", "origin", ref]);
if (remote.status === 0) fail(`Branch ${branch} already exists on origin`);
if (remote.status !== 2)
	fail(`Could not check origin for ${branch}: ${remote.stderr.trim()}`);

const folder = join(root, ".worktrees", branch.replace("/", "-"));
if (existsSync(folder)) fail(`Folder ${folder} already exists`);

const added = spawnSync(
	"git",
	["worktree", "add", "--no-track", "-b", branch, folder, "origin/main"],
	{ stdio: "inherit" },
);
if (added.status !== 0) fail("Could not create the worktree");

if (existsSync(join(folder, "package.json"))) {
	const installed = spawnSync("npm", ["ci"], {
		cwd: folder,
		stdio: "inherit",
	});
	if (installed.status !== 0) fail(`npm ci failed in ${folder}`);
}

console.log(folder);
