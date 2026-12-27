// Runs drizzle-kit the way an app does: the package's `drizzle-fixture.ts` (what its README
// tells an app to put in its schema), resolved from the packed tarball. drizzle-kit loads it
// with `require`.
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { exec } from "./release.mjs";

export const FIXTURE = "drizzle-fixture.ts";
const SCHEMA_EXPORT = /(^|[/-])(schema|drizzle)$/;

/** Export paths an app's schema file may load. */
export function schemaEntrypoints(manifest) {
	return Object.keys(manifest.exports ?? {}).filter((key) => SCHEMA_EXPORT.test(key));
}

/** Problems found, empty when a migration can be generated from the schema exports. */
export function schemaExportProblems(root, pkg, tarball, app) {
	const entrypoints = schemaEntrypoints(pkg.manifest);
	if (!entrypoints.length) return [];
	const { name, peerDependencies, dependencies } = pkg.manifest;
	const file = join(root, pkg.dir, FIXTURE);
	if (!existsSync(file)) return [`needs a ${FIXTURE} that uses its schema exports`];
	const fixture = readFileSync(file, "utf8");
	const unused = entrypoints.filter((key) => !fixture.includes(`"${name}${key.slice(1)}"`));
	if (unused.length) return [`${FIXTURE} does not load ${unused.join(", ")}`];

	const installed = join(app, "node_modules", name);
	mkdirSync(installed, { recursive: true });
	const untar = exec("tar", ["-xzf", tarball, "-C", installed, "--strip-components=1"]);
	if (untar.code !== 0) return [`could not unpack the tarball\n${untar.stderr}`];
	// The peers an app would have installed, taken from the workspace.
	for (const dep of Object.keys({ ...dependencies, ...peerDependencies, "drizzle-orm": "" })) {
		const link = join(app, "node_modules", dep);
		const found = [join(root, pkg.dir), root]
			.map((from) => join(from, "node_modules", dep))
			.find((path) => existsSync(path));
		if (!found || existsSync(link)) continue;
		mkdirSync(dirname(link), { recursive: true });
		symlinkSync(found, link);
	}
	writeFileSync(join(app, "schema.ts"), fixture);
	const result = exec(
		join(root, "node_modules", ".bin", "drizzle-kit"),
		["generate", "--dialect", "postgresql", "--schema", "./schema.ts", "--out", "drizzle"],
		{ cwd: app },
	);
	const out = join(app, "drizzle");
	const migrated =
		existsSync(out) &&
		readdirSync(out)
			.filter((f) => f.endsWith(".sql"))
			.some((f) => readFileSync(join(out, f), "utf8").includes("CREATE TABLE"));
	// drizzle-kit can exit 0 after failing to load, so look for the migration itself.
	if (result.code === 0 && migrated) return [];
	return [`drizzle-kit generate failed on ${FIXTURE}\n${result.stdout}${result.stderr}`];
}
