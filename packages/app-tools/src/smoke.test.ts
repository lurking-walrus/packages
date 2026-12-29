import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo, createServer as createSocket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runSmoke, type SmokeCheck, smokeFailures } from "./smoke";

const PRODUCTION = (nonce: string) =>
	`default-src 'self'; script-src 'nonce-${nonce}' 'strict-dynamic'`;
const DEV = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'";
const page = (nonce: string, main: string) =>
	`<html><body>${main}<script nonce="${nonce}">boot()</script></body></html>`;

let server: Server;
let base: string;
let count = 0;

beforeAll(async () => {
	vi.spyOn(console, "log").mockImplementation(() => undefined);
	vi.spyOn(console, "error").mockImplementation(() => undefined);
	server = createServer((req, res) => {
		const nonce = `n${++count}`;
		if (req.url === "/private") {
			res.writeHead(307, { location: "/sign-in?next=%2Fprivate" }).end();
			return;
		}
		const csp = req.url === "/dev" ? DEV : PRODUCTION(req.url === "/cached" ? "same" : nonce);
		res.writeHead(200, { "content-security-policy": csp });
		if (req.url === "/blank") res.end(page(nonce, ""));
		else if (req.url === "/cached") res.end(page("same", "<h1>Hello</h1>"));
		else res.end(page(nonce, "<h1>Hello</h1><input><input>"));
	});
	await new Promise<void>((done) => server.listen(0, done));
	base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
	server.close();
	vi.restoreAllMocks();
});

const home: SmokeCheck = { path: "/", desc: "home", contains: ["Hello"] };
const redirect: SmokeCheck = {
	path: "/private",
	desc: "signed-out redirect",
	status: 307,
	locationContains: "/sign-in?next=%2Fprivate",
	checkCsp: false,
};
const failing = async (check: SmokeCheck) => (await smokeFailures(base, [check])).join("\n");

describe("smoke", () => {
	it("passes a server-rendered page and an expected redirect", async () => {
		expect(await smokeFailures(base, [home, redirect])).toEqual([]);
	});

	it("fails on a blank page", async () => {
		expect(await failing({ path: "/blank", desc: "blank", contains: ["Hello"] })).toContain(
			'server HTML is missing "Hello"',
		);
	});

	it("fails on a dev server's policy", async () => {
		expect(await failing({ path: "/dev", desc: "dev" })).toContain(
			"refusing to smoke a dev server",
		);
	});

	it("fails when two requests get the same nonce", async () => {
		expect(await failing({ path: "/cached", desc: "cached" })).toContain("the same nonce");
	});

	it("fails when there are fewer matches than expected", async () => {
		expect(await failing({ ...home, atLeast: { needle: "<input>", count: 3 } })).toContain(
			"found 2 of",
		);
	});

	it("fails when a redirect goes somewhere else, or does not happen", async () => {
		const other = await smokeFailures(base, [home, { ...redirect, locationContains: "/login" }]);
		expect(other.join("\n")).toContain("does not contain");
		const none = await smokeFailures(base, [home, { ...redirect, path: "/" }]);
		expect(none.join("\n")).toContain("status 200, expected 307");
	});

	it("does not let a page skip the policy check, or a run skip it everywhere", async () => {
		const skipped = await smokeFailures(base, [
			home,
			{ path: "/dev", desc: "dev", checkCsp: false },
		]);
		expect(skipped.join("\n")).toContain("only allowed for a redirect");
		expect((await smokeFailures(base, [redirect])).join("\n")).toContain("no check looks at");
	});
});

describe("runSmoke starting the server", () => {
	const app = mkdtempSync(path.join(tmpdir(), "smoke-app-"));
	afterAll(() => {
		rmSync(app, { recursive: true, force: true });
		process.exitCode = 0;
	});

	/** A stand-in for Next's own command file, which Node runs directly. */
	const next = (script: string) => {
		const bin = path.join(app, "node_modules/next/dist/bin");
		mkdirSync(bin, { recursive: true });
		writeFileSync(path.join(app, "package.json"), "{}");
		writeFileSync(path.join(bin, "next"), script);
	};
	const freePort = () =>
		new Promise<string>((done) => {
			const socket = createSocket().listen(0, () => {
				const { port } = socket.address() as AddressInfo;
				socket.close(() => done(String(port)));
			});
		});

	it("boots `next start` with the given environment and stops it", async () => {
		next(`
			const port = process.argv[process.argv.indexOf("-p") + 1];
			let n = 0;
			require("node:http").createServer((req, res) => {
				const nonce = "n" + ++n;
				res.writeHead(200, { "content-security-policy": "script-src 'nonce-" + nonce + "' 'strict-dynamic'" });
				res.end(process.env.SMOKE_GREETING + '<script nonce="' + nonce + '"></script>');
			}).listen(Number(port));
		`);
		const port = await freePort();
		const passed = await runSmoke({
			checks: [home],
			cwd: app,
			port,
			env: { SMOKE_GREETING: "Hello" },
		});
		expect(passed).toBe(true);
		await vi.waitFor(async () => {
			await expect(fetch(`http://localhost:${port}`)).rejects.toThrow();
		});
	});

	it("fails when the server exits", async () => {
		next("process.exit(1);");
		expect(await runSmoke({ checks: [home], cwd: app, port: await freePort() })).toBe(false);
	});
});
