import { glob, mkdir, writeFile } from "node:fs/promises";
import openapiTS, { astToString } from "openapi-typescript";

const root = new URL("..", import.meta.url);

for await (const spec of glob("src/tools/*/openapi.json", { cwd: root })) {
	const source = new URL(spec, root);
	const types = astToString(await openapiTS(source));
	await mkdir(new URL("generated/", source), { recursive: true });
	await writeFile(new URL("generated/api.d.ts", source), types);
	console.log(`generated types for ${spec}`);
}
