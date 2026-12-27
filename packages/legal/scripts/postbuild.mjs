// Post-build fixups for the package dist: rename tsdown's .d.mts declarations to .d.ts so
// the `types` export conditions resolve them, repoint the chunk imports inside them, put
// "use client" back on the client entry (bundling drops it), and copy the stylesheet.
import {
	copyFileSync,
	existsSync,
	readdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

const dist = "dist";
for (const name of readdirSync(dist)) {
	if (!name.endsWith(".d.mts")) continue;
	renameSync(join(dist, name), join(dist, name.replace(/\.d\.mts$/, ".d.ts")));
}
for (const name of readdirSync(dist)) {
	if (!name.endsWith(".d.ts")) continue;
	const path = join(dist, name);
	const source = readFileSync(path, "utf8");
	const fixed = source.replace(/from "(\.\/[^"]+)\.mjs"/g, 'from "$1.js"');
	if (fixed !== source) writeFileSync(path, fixed);
}
const client = join(dist, "client.mjs");
const code = readFileSync(client, "utf8");
if (!code.startsWith('"use client"')) writeFileSync(client, `"use client";\n${code}`);
copyFileSync("src/styles.css", join(dist, "styles.css"));
if (!existsSync(join(dist, "index.d.ts"))) {
	throw new Error("postbuild: dist/index.d.ts is missing.");
}
