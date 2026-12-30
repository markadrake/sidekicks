import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const file =
	process.env.SIDEKICKS_DB ??
	fileURLToPath(new URL("../../data/sidekicks.db", import.meta.url));
if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });

export const database = new DatabaseSync(file);
database.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
