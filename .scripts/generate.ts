import { glob, mkdir, writeFile } from "node:fs/promises";
import { House, Image } from "lucide";
import openapiTS, { astToString } from "openapi-typescript";

const root = new URL("..", import.meta.url);

const icons = new URL("src/client/shared/generated/", root);
await mkdir(icons, { recursive: true });
await writeFile(
	new URL("icons.ts", icons),
	`type Icon = [tag: string, attributes: Record<string, string | number>][];
export const icons: Record<"house" | "image", Icon> = ${JSON.stringify({ house: House, image: Image })};
`,
);
console.log("generated icons");

for await (const spec of glob("src/tools/*/openapi.json", { cwd: root })) {
	const source = new URL(spec, root);
	const types = astToString(await openapiTS(source));
	await mkdir(new URL("generated/", source), { recursive: true });
	await writeFile(new URL("generated/api.d.ts", source), types);
	console.log(`generated types for ${spec}`);
}
