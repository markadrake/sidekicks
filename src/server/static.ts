import { readdir, readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const types: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".wasm": "application/wasm",
};

export function sendJson(
	res: ServerResponse,
	status: number,
	body: unknown,
	headers: Record<string, string> = {},
): void {
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"x-content-type-options": "nosniff",
		...headers,
	});
	res.end(JSON.stringify(body));
}

export async function staticFiles(toolsDir: string) {
	const files = new Map<string, string>();
	async function mount(url: string, dir: string, extensions: string[]) {
		const names = await readdir(dir, { recursive: true }).catch((cause) => {
			if (cause.code === "ENOENT") return [];
			throw cause;
		});
		for (const name of names) {
			if (extensions.includes(extname(name)))
				files.set(name === "index.html" ? url : url + name, join(dir, name));
		}
	}
	async function mountAll() {
		await mount("/", join(root, "src/client"), [".html", ".css"]);
		await mount("/", join(root, "dist/client"), [".js"]);
		await mount(
			"/vendor/rive/",
			join(root, "node_modules/@rive-app/webgl2-advanced"),
			[".mjs", ".wasm"],
		);
		const entries = await readdir(toolsDir, { withFileTypes: true }).catch(
			(cause) => {
				if (cause.code === "ENOENT") return [];
				throw cause;
			},
		);
		for (const { name } of entries.filter((entry) => entry.isDirectory())) {
			await mount(`/${name}/`, join(toolsDir, name, "client"), [
				".html",
				".css",
			]);
			await mount(`/${name}/`, join(root, "dist/tools", name, "client"), [
				".js",
			]);
		}
	}
	await mountAll();

	return async (
		req: IncomingMessage,
		res: ServerResponse,
		path: string,
	): Promise<boolean> => {
		if (!files.has(path) && types[extname(path)]) await mountAll();
		const file = files.get(path);
		if (!file) return false;
		if (req.method !== "GET" && req.method !== "HEAD") {
			sendJson(
				res,
				405,
				{ error: "Method not allowed" },
				{ allow: "GET, HEAD" },
			);
			return true;
		}
		const content = await readFile(file);
		res.writeHead(200, {
			"content-type": types[extname(file)]!,
			"content-length": content.length,
			"cache-control": "no-cache",
			"x-content-type-options": "nosniff",
		});
		res.end(req.method === "HEAD" ? undefined : content);
		return true;
	};
}
