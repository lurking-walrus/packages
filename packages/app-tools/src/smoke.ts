/**
 * The production-render smoke test. An app keeps only its list of checks:
 *
 *   import { runSmoke, type SmokeCheck } from "@kornorg/app-tools/smoke";
 *   const CHECKS: SmokeCheck[] = [{ path: "/", desc: "home", contains: ["Get started"] }];
 *   await runSmoke({ checks: CHECKS });
 *
 * It boots the built app with `next start`, so the strict nonce Content-Security-Policy is
 * live, and asserts that each route SERVER-renders its content instead of an empty
 * client-only shell. Every page is requested twice, and each <script> must carry that
 * response's nonce or an allowed hash, which a prerendered or cached page does not.
 * A dev server's policy fails the run.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export type SmokeCheck = {
	path: string;
	desc: string;
	/** Every substring here must appear in the response body. */
	contains?: string[];
	/** A needle that must appear at least `count` times. */
	atLeast?: { needle: string; count: number };
	/** Expected HTTP status (default 200). Redirects are not followed. */
	status?: number;
	/** A substring the `location` header of a redirect must contain. */
	locationContains?: string;
	/**
	 * `false` skips the policy and script checks, for a redirect that is answered before
	 * the policy is added. Only allowed with a 3xx `status`: a page cannot opt out.
	 */
	checkCsp?: boolean;
};

export type SmokeOptions = {
	checks: SmokeCheck[];
	/** A server that is already running. Default: `SMOKE_BASE_URL`, else `next start`. */
	baseUrl?: string;
	/** Default: `PORT`, else 3000. */
	port?: string;
	/** Environment the server needs to boot. What is already set wins. */
	env?: Record<string, string>;
	/** The app's folder. */
	cwd?: string;
	/** How long the server may take to answer. */
	timeoutMs?: number;
};

const directives = (csp: string | null) => csp?.split(";").map((d) => d.trim()) ?? [];

/** The strict production policy has 'strict-dynamic' and no 'unsafe-inline' in script-src. */
function policyProblems(csp: string | null): string[] {
	if (!csp) return ["no content-security-policy response header"];
	const scriptSrc = directives(csp).find((d) => d.startsWith("script-src "));
	if (!scriptSrc) return ["CSP has no script-src directive"];
	if (!scriptSrc.includes("'strict-dynamic'") || scriptSrc.includes("'unsafe-inline'")) {
		return [
			`script-src is not the strict production policy, refusing to smoke a dev server (got: ${scriptSrc})`,
		];
	}
	return [];
}

/** Under 'strict-dynamic' a script runs only with this response's nonce or an allowed hash. */
function scriptProblems(csp: string | null, body: string) {
	const problems: string[] = [];
	const sources =
		directives(csp)
			.find((d) => d.startsWith("script-src "))
			?.split(/\s+/) ?? [];
	const nonce = sources.find((s) => s.startsWith("'nonce-"))?.slice("'nonce-".length, -1);
	if (!nonce) problems.push("script-src has no nonce");

	const scripts = [...body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)];
	if (scripts.length === 0) problems.push("no <script> tags found");
	const blocked = scripts.filter(([, attrs = "", code = ""]) => {
		const type = /\stype="([^"]*)"/.exec(attrs)?.[1];
		// A data block such as JSON-LD is never executed.
		if (type && !/^(module|importmap|text\/javascript)$/i.test(type)) return false;
		if (nonce && attrs.includes(` nonce="${nonce}"`)) return false;
		if (/\ssrc=/.test(attrs)) return true;
		return !sources.includes(`'sha256-${createHash("sha256").update(code).digest("base64")}'`);
	});
	if (blocked.length > 0) {
		problems.push(
			`${blocked.length} of ${scripts.length} scripts have neither this response's nonce nor an allowed hash, so the browser blocks them`,
		);
	}
	return { nonce, problems };
}

async function get(url: string) {
	const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
	return { res, body: await res.text() };
}

async function checkRoute(base: string, check: SmokeCheck): Promise<string[]> {
	const expected = check.status ?? 200;
	const redirect = expected >= 300 && expected < 400;
	if (check.checkCsp === false && !redirect) {
		return ["checkCsp: false is only allowed for a redirect (3xx status)"];
	}

	const { res, body } = await get(`${base}${check.path}`);
	const problems: string[] = [];
	if (res.status !== expected) problems.push(`status ${res.status}, expected ${expected}`);

	if (check.locationContains !== undefined) {
		const location = res.headers.get("location");
		if (!location?.includes(check.locationContains)) {
			problems.push(
				`location ${JSON.stringify(location)} does not contain ${JSON.stringify(check.locationContains)}`,
			);
		}
	}

	if (check.checkCsp !== false) {
		const csp = res.headers.get("content-security-policy");
		problems.push(...policyProblems(csp));
		const first = scriptProblems(csp, body);
		problems.push(...first.problems);
		// Again: the second request is the one a cache would answer.
		const again = await get(`${base}${check.path}`);
		const second = scriptProblems(again.res.headers.get("content-security-policy"), again.body);
		problems.push(...second.problems.map((p) => `second request: ${p}`));
		if (first.nonce && first.nonce === second.nonce) {
			problems.push("two requests got the same nonce");
		}
	}

	for (const needle of check.contains ?? []) {
		if (!body.includes(needle)) {
			problems.push(`server HTML is missing ${JSON.stringify(needle)}: blank or partial render?`);
		}
	}
	if (check.atLeast) {
		const count = body.split(check.atLeast.needle).length - 1;
		if (count < check.atLeast.count) {
			problems.push(
				`found ${count} of ${JSON.stringify(check.atLeast.needle)}, expected at least ${check.atLeast.count}`,
			);
		}
	}
	return problems;
}

/** Every problem with every route of the server at `baseUrl`. Empty means it passed. */
export async function smokeFailures(baseUrl: string, checks: SmokeCheck[]): Promise<string[]> {
	// A run that looks at no page's policy would pass against a dev server.
	if (!checks.some((c) => c.checkCsp !== false)) {
		return ["no check looks at a page's Content-Security-Policy"];
	}
	const failures: string[] = [];
	for (const check of checks) {
		let problems: string[];
		try {
			problems = await checkRoute(baseUrl, check);
		} catch (err) {
			problems = [`request failed: ${(err as Error).message}`];
		}
		console.log(`  ${problems.length ? "✗" : "✓"} ${check.path}: ${check.desc}`);
		failures.push(...problems.map((p) => `${check.path} (${check.desc}): ${p}`));
	}
	return failures;
}

/** `next start`, run by Node itself: no shell or `pnpm exec`, so it also works on Windows. */
function startServer(cwd: string, port: string, env: Record<string, string>) {
	const next = createRequire(path.resolve(cwd, "package.json")).resolve("next/dist/bin/next");
	return spawn(process.execPath, [next, "start", "-p", port], {
		cwd,
		stdio: ["ignore", "inherit", "inherit"],
		env: { ...env, ...process.env },
	});
}

async function answers(url: string, alive: () => boolean, timeoutMs: number): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline && alive()) {
		try {
			if ((await get(url)).res.status < 500) return true;
		} catch {
			// not up yet
		}
		await sleep(250);
	}
	return false;
}

/**
 * Run the checks and report. Resolves to whether they passed, and sets the exit code
 * when they did not.
 */
export async function runSmoke(options: SmokeOptions): Promise<boolean> {
	const port = options.port ?? process.env.PORT ?? "3000";
	const provided = options.baseUrl ?? process.env.SMOKE_BASE_URL;
	const baseUrl = provided ?? `http://localhost:${port}`;
	console.log(`Render smoke against ${baseUrl}`);

	const server = provided
		? undefined
		: startServer(options.cwd ?? process.cwd(), port, options.env ?? {});
	let exited = false;
	server?.on("exit", () => {
		exited = true;
	});

	let failures: string[];
	try {
		const ready =
			!server || ((await answers(baseUrl, () => !exited, options.timeoutMs ?? 60_000)) && !exited);
		failures = ready
			? await smokeFailures(baseUrl, options.checks)
			: ["the production server did not become ready"];
	} finally {
		if (server && !exited) server.kill("SIGTERM");
	}

	if (failures.length === 0) {
		console.log(`\n✓ Render smoke passed (${options.checks.length} routes).`);
		return true;
	}
	console.error(`\n✗ Render smoke failed with ${failures.length} problem(s):`);
	for (const failure of failures) console.error(`  • ${failure}`);
	process.exitCode = 1;
	return false;
}
