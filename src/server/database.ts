import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const checkout = fileURLToPath(new URL("../../", import.meta.url));
const mainFolder = checkout.split("/.worktrees/")[0]!;
const file =
	process.env.SIDEKICKS_DB ?? join(mainFolder, "data", "sidekicks.db");
if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });

export const database = new DatabaseSync(file);
database.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
