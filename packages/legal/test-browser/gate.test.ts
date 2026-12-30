/**
 * The script gate in a real Chromium. The page and the "tracker" are served by request
 * interception, so no server or port is used.
 */
import { readFileSync } from "node:fs";
import { type Browser, chromium, type Page } from "@playwright/test";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectNothingBeforeConsent, findBeforeConsent } from "../src/testing/browser";

const APP = "https://app.test/";
const TRACKER = "https://tracker.test/t.js";

let browser: Browser;
let bundle: string;

beforeAll(async () => {
	const result = await build({
		entryPoints: ["test-browser/fixture.tsx"],
		bundle: true,
		write: false,
		format: "iife",
		jsx: "automatic",
		define: { "process.env.NODE_ENV": '"production"' },
	});
	bundle = result.outputFiles[0]!.text;
	browser = await chromium.launch();
});
afterAll(async () => {
	await browser?.close();
});

async function open({ gpc = false, url = APP } = {}) {
	const context = await browser.newContext();
	if (gpc) {
		await context.addInitScript(() => {
			Object.defineProperty(navigator, "globalPrivacyControl", { get: () => true });
		});
	}
	const tracked: string[] = [];
	await context.route("**/*", (route) => {
		const target = new URL(route.request().url());
		if (target.hostname === "tracker.test") {
			tracked.push(target.href);
			return route.fulfill({
				contentType: "text/javascript",
				body: 'document.cookie = "_trk_id=1; Path=/";',
			});
		}
		if (target.pathname === "/app.js") {
			return route.fulfill({ contentType: "text/javascript", body: bundle });
		}
		return route.fulfill({
			contentType: "text/html",
			body: `<!doctype html><html lang="en"><style>${readFileSync("src/styles.css", "utf8")}</style><div id="root"></div><script src="/app.js"></script></html>`,
		});
	});
	const page = await context.newPage();
	if (url) {
		await page.goto(url);
		await page.getByRole("heading", { name: "Page" }).waitFor();
	}
	return { context, page, tracked };
}

const cookies = async (page: Page) => (await page.context().cookies()).map((c) => c.name).sort();
const banner = (page: Page) => page.getByRole("region", { name: "Cookies" });

describe("consent gate in Chromium", () => {
	it("loads nothing before a choice, then loads on accept and stops after withdrawal", async () => {
		const { context, page, tracked } = await open({ url: "" });
		await expectNothingBeforeConsent(page, { url: APP });
		expect(tracked).toEqual([]);

		// Keyboard only: the banner's buttons are reachable and operable.
		await banner(page).getByRole("button", { name: "Accept" }).focus();
		await page.keyboard.press("Enter");
		await banner(page).waitFor({ state: "detached" });
		await expect.poll(() => cookies(page)).toEqual(["_trk_id", "consent"]);
		expect(tracked).toEqual([TRACKER]);

		await page.reload();
		await expect.poll(() => tracked.length).toBe(2);
		expect(await banner(page).count()).toBe(0);

		// Withdraw through the dialog: its cookie goes, the page reloads, no new request.
		await page.getByRole("button", { name: "Cookie settings" }).press("Enter");
		const dialog = page.getByRole("dialog", { name: "Your choices" });
		await dialog.getByRole("checkbox", { name: "Statistics" }).press("Space");
		const reloaded = page.waitForEvent("load");
		await dialog.getByRole("button", { name: "Save" }).press("Enter");
		await reloaded;
		await page.getByRole("heading", { name: "Page" }).waitFor();
		expect(await cookies(page)).toEqual(["consent"]);
		expect(tracked).toHaveLength(2);
		await context.close();
	});

	it("keeps it off after reject, and asks despite an old dismissed notice", async () => {
		const { context, page, tracked } = await open();
		await page.evaluate(() => localStorage.setItem("cookie-notice-dismissed", "1"));
		await page.reload();
		await banner(page).getByRole("button", { name: "Reject" }).click();
		await page.reload();
		await page.getByRole("heading", { name: "Page" }).waitFor();
		expect(tracked).toEqual([]);
		expect(await banner(page).count()).toBe(0);
		await context.close();
	});

	it("respects Global Privacy Control over a stored yes", async () => {
		const { context, page, tracked } = await open({ gpc: true, url: "" });
		await context.addCookies([{ name: "consent", value: "v=1&analytics=1", url: APP }]);
		const found = await findBeforeConsent(page, { url: APP, allowedCookies: ["consent"] });
		expect(found).toEqual({ requests: [], cookies: [] });
		await page.getByRole("button", { name: "Cookie settings" }).click();
		const box = page.getByRole("checkbox", { name: "Statistics" });
		expect(await box.isDisabled()).toBe(true);
		expect(await box.isChecked()).toBe(false);
		// Escape closes it and focus returns to the control that opened it.
		await page.keyboard.press("Escape");
		await expect
			.poll(() => page.evaluate(() => document.activeElement?.textContent))
			.toBe("Cookie settings");
		expect(tracked).toEqual([]);
		await context.close();
	});

	it("does not repeat a notice someone dismissed before the package", async () => {
		const { context, page } = await open({ url: `${APP}#notice` });
		await banner(page).waitFor();
		await page.evaluate(() => localStorage.setItem("cookie-notice-dismissed", "1"));
		await page.reload();
		await page.getByRole("heading", { name: "Page" }).waitFor();
		expect(await banner(page).count()).toBe(0);

		await page.evaluate(() => localStorage.clear());
		await page.reload();
		await banner(page).getByRole("button", { name: "Got it" }).click();
		await banner(page).waitFor({ state: "detached" });
		expect(await cookies(page)).toEqual(["consent"]);
		await context.close();
	});

	it("keeps the terms dialog modal until answered", async () => {
		const { context, page } = await open({ url: `${APP}#terms` });
		const dialog = page.getByRole("dialog", { name: "Terms changed" });
		await dialog.waitFor();
		const agree = dialog.getByRole("button", { name: "I agree" });
		expect(await agree.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		await expect.poll(() => dialog.isVisible()).toBe(true);
		// The page behind is inert.
		await expect(
			page.getByRole("button", { name: "Cookie settings" }).click({ timeout: 500 }),
		).rejects.toThrow();
		await agree.press("Enter");
		await dialog.waitFor({ state: "hidden" });
		await context.close();
	});
});

describe("a notice remembered in localStorage", () => {
	/** Every `document.cookie` write that would leave a cookie behind, however briefly. */
	async function watched({
		blocked = false,
		cookie = "",
		stored = {} as Record<string, string>,
	} = {}) {
		const { context, page } = await open({ url: "" });
		await context.addInitScript(
			([blocked, stored]) => {
				const writes: string[] = [];
				Object.assign(window, { cookieWrites: writes });
				const own = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;
				Object.defineProperty(document, "cookie", {
					get: () => own.get!.call(document),
					set: (value: string) => {
						if (!value.includes("Max-Age=0")) writes.push(value);
						own.set!.call(document, value);
					},
				});
				if (blocked) {
					Object.defineProperty(window, "localStorage", {
						get: () => {
							throw new DOMException("blocked", "SecurityError");
						},
					});
				} else if (!sessionStorage.getItem("seeded")) {
					sessionStorage.setItem("seeded", "1");
					for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
				}
			},
			[blocked, stored] as const,
		);
		if (cookie) await context.addCookies([{ name: "consent", value: cookie, url: APP }]);
		const go = async (hash: string) => {
			await page.goto("about:blank");
			await page.goto(`${APP}${hash}`);
			await page.getByRole("heading", { name: "Page" }).waitFor();
		};
		const writes = () =>
			page.evaluate(() => (window as unknown as { cookieWrites: string[] }).cookieWrites);
		const local = (key: string) => page.evaluate((key) => localStorage.getItem(key), key);
		return { context, page, go, writes, local };
	}

	it("keeps a dismissal without ever setting a cookie, until the version moves on", async () => {
		const { context, page, go, writes, local } = await watched();
		await go("#local");
		await banner(page).getByRole("button", { name: "Got it" }).click();
		await banner(page).waitFor({ state: "detached" });
		expect(await writes()).toEqual([]);
		expect(await cookies(page)).toEqual([]);
		expect(await local("consent")).toMatch(/^v=1&t=\d+$/);
		// The earlier flag too, so going back to an older release asks nobody again.
		expect(await local("cookie-notice-dismissed")).toBe("1");

		await go("#local");
		expect(await banner(page).count()).toBe(0);
		await go("#local-2");
		await banner(page).waitFor();
		await banner(page).getByRole("button", { name: "Got it" }).click();
		await banner(page).waitFor({ state: "detached" });
		await go("#local-2");
		expect(await banner(page).count()).toBe(0);
		await context.close();
	});

	it("takes over a dismissal from the cookie and from the earlier flag", async () => {
		for (const before of [
			{ cookie: "v=1&t=1700000000" },
			{ stored: { "cookie-notice-dismissed": "1" } },
		]) {
			const { context, page, go, writes, local } = await watched(before);
			await go("#local");
			expect(await banner(page).count()).toBe(0);
			await expect.poll(() => local("consent")).toMatch(/^v=1/);
			expect(await cookies(page)).toEqual([]);
			expect(await writes()).toEqual([]);
			await context.close();
		}
	});

	it("is still known after going back to the cookie", async () => {
		const { context, page, go } = await watched({ stored: { consent: "v=1&t=1700000000" } });
		await go("#notice");
		expect(await banner(page).count()).toBe(0);
		await context.close();
	});

	it("with storage blocked, hides for this page and still sets no cookie", async () => {
		const { context, page, go, writes } = await watched({ blocked: true });
		await go("#local");
		await banner(page).getByRole("button", { name: "Got it" }).click();
		await banner(page).waitFor({ state: "detached" });
		expect(await writes()).toEqual([]);
		expect(await cookies(page)).toEqual([]);
		await context.close();
	});

	it("with storage blocked, keeps the cookie that already says so", async () => {
		const { context, page, go } = await watched({ blocked: true, cookie: "v=1&t=1700000000" });
		await go("#local");
		expect(await banner(page).count()).toBe(0);
		expect(await cookies(page)).toEqual(["consent"]);
		await context.close();
	});
});
