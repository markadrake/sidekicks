import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { HttpError } from "../../server/tool.ts";

const dist = fileURLToPath(new URL("../../../dist/", import.meta.url));
const rivePackage = fileURLToPath(
	new URL("../../../node_modules/@rive-app/webgl2-advanced/", import.meta.url),
);
const origin = "https://sidekicks.invalid";
const timeout = 45_000;

const browsers = [
	"Google Chrome",
	"Brave Browser",
	"Microsoft Edge",
	"Chromium",
];

export function findBrowser(): string | undefined {
	const chosen = process.env.SIDEKICKS_BROWSER;
	const paths = chosen
		? [chosen]
		: browsers.map(
				(name) => `/Applications/${name}.app/Contents/MacOS/${name}`,
			);
	return paths.find((path) => existsSync(path));
}

export type Evaluate = <Result>(expression: string) => Promise<Result>;

type Message = {
	id?: number;
	method?: string;
	params?: { requestId: string; request: { url: string } };
	result?: unknown;
	error?: { message: string };
	sessionId?: string;
};

function contained(root: string, name: string): string | undefined {
	const candidate = join(root, name);
	const prefix = root.endsWith("/") ? root : `${root}/`;
	return candidate.startsWith(prefix) ? candidate : undefined;
}

async function serve(url: string) {
	const pathname = new URL(url).pathname;
	const page = pathname === "/";
	const vendor = pathname.startsWith("/vendor/rive/")
		? contained(rivePackage, pathname.slice("/vendor/rive/".length))
		: undefined;
	const script = join(dist, pathname);
	const path = vendor ?? (script.startsWith(dist) ? script : undefined);
	const allowed =
		path !== undefined &&
		(vendor
			? path.endsWith(".mjs") || path.endsWith(".wasm")
			: path.endsWith(".js"));
	const found = allowed
		? await readFile(path).catch(() => undefined)
		: undefined;
	const body = page ? Buffer.from("<!doctype html>") : found;
	const type = page
		? "text/html"
		: path?.endsWith(".wasm")
			? "application/wasm"
			: "text/javascript";
	return {
		responseCode: body ? 200 : 404,
		responseHeaders: [{ name: "content-type", value: type }],
		body: body?.toString("base64") ?? "",
	};
}

async function connect(url: string) {
	const socket = new WebSocket(url);
	const waiting = new Map<number, PromiseWithResolvers<unknown>>();
	let last = 0;
	const send = <Result>(
		method: string,
		params: object = {},
		sessionId?: string,
	): Promise<Result> => {
		if (socket.readyState !== WebSocket.OPEN)
			return Promise.reject(new Error("The browser closed"));
		const pending = Promise.withResolvers<unknown>();
		waiting.set(++last, pending);
		socket.send(JSON.stringify({ id: last, method, params, sessionId }));
		return pending.promise as Promise<Result>;
	};
	socket.addEventListener("message", ({ data }) => {
		const message = JSON.parse(String(data)) as Message;
		if (message.id) {
			const pending = waiting.get(message.id);
			waiting.delete(message.id);
			if (message.error) pending?.reject(new Error(message.error.message));
			else pending?.resolve(message.result);
		} else if (message.method === "Fetch.requestPaused" && message.params) {
			const { requestId, request } = message.params;
			serve(request.url)
				.then((response) =>
					send(
						"Fetch.fulfillRequest",
						{ requestId, ...response },
						message.sessionId,
					),
				)
				.catch(() => {});
		}
	});
	socket.addEventListener("close", () => {
		for (const pending of waiting.values())
			pending.reject(new Error("The browser closed"));
		waiting.clear();
	});
	await new Promise((resolve, reject) => {
		socket.addEventListener("open", resolve);
		socket.addEventListener("error", () =>
			reject(new Error("Could not connect to the browser")),
		);
	});
	return { send, close: () => socket.close() };
}

export async function withBrowser<Result>(
	use: (evaluate: Evaluate) => Promise<Result>,
	limit = timeout,
): Promise<Result> {
	const executable = findBrowser();
	if (!executable)
		throw new HttpError(
			501,
			`No browser found to draw the images. Install ${browsers.join(", ")} in /Applications, or set SIDEKICKS_BROWSER to the program file of a Chromium-based browser.`,
		);
	const profile = await mkdtemp(join(tmpdir(), "sidekicks-browser-"));
	const child = spawn(
		executable,
		[
			"--headless=new",
			`--user-data-dir=${profile}`,
			"--remote-debugging-port=0",
			"--no-first-run",
			"--no-default-browser-check",
			"--use-mock-keychain",
			"about:blank",
		],
		{ stdio: "ignore" },
	);
	let running = true;
	const exited = new Promise<void>((resolve) => {
		const stop = () => {
			running = false;
			resolve();
		};
		child.once("exit", stop);
		child.once("error", stop);
	});

	let socket: Awaited<ReturnType<typeof connect>> | undefined;
	const drive = async () => {
		let address: string[] = [];
		while (address.length < 2) {
			if (!running) throw new HttpError(500, "The browser did not start");
			await sleep(50);
			address = await readFile(join(profile, "DevToolsActivePort"), "utf8")
				.then((text) => text.trim().split("\n"))
				.catch(() => []);
		}
		socket = await connect(`ws://127.0.0.1:${address[0]}${address[1]}`);
		const { send } = socket;
		const { targetId } = await send<{ targetId: string }>(
			"Target.createTarget",
			{ url: "about:blank" },
		);
		const { sessionId } = await send<{ sessionId: string }>(
			"Target.attachToTarget",
			{ targetId, flatten: true },
		);
		await send(
			"Fetch.enable",
			{ patterns: [{ urlPattern: `${origin}/*` }] },
			sessionId,
		);
		await send("Page.navigate", { url: `${origin}/` }, sessionId);
		const evaluate = async <Value>(expression: string) => {
			const { result, exceptionDetails } = await send<{
				result: { value: Value };
				exceptionDetails?: { exception?: { description?: string } };
			}>(
				"Runtime.evaluate",
				{ expression, awaitPromise: true, returnByValue: true },
				sessionId,
			);
			if (exceptionDetails)
				throw new HttpError(
					500,
					`The image could not be drawn: ${exceptionDetails.exception?.description}`,
				);
			return result.value;
		};
		while ((await evaluate<string>("location.origin")) !== origin)
			await sleep(20);
		return use(evaluate);
	};

	const timer = new AbortController();
	try {
		return await Promise.race([
			drive(),
			sleep(limit, undefined, { signal: timer.signal }).then(() => {
				throw new HttpError(
					500,
					"The browser took too long to draw the images",
				);
			}),
		]);
	} finally {
		timer.abort();
		socket?.close();
		child.kill();
		const force = setTimeout(() => child.kill("SIGKILL"), 3000);
		await exited;
		clearTimeout(force);
		await rm(profile, {
			recursive: true,
			force: true,
			maxRetries: 10,
			retryDelay: 100,
		});
	}
}
