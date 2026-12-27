/**
 * For an app's Playwright test. Opens a page as a first-time visitor and reports every
 * third-party script and every cookie that appeared without a choice:
 *
 *   test("nothing optional loads before consent", async ({ page }) => {
 *     await expectNothingBeforeConsent(page, { url: "/", allowedCookies: ["better-auth."] });
 *   });
 *
 * It takes Playwright's `page` by shape, so the package does not depend on Playwright.
 */

type RequestLike = { url(): string; resourceType(): string };

export type PageLike = {
	on(event: "request", listener: (request: RequestLike) => void): unknown;
	goto(url: string, options?: { waitUntil?: "networkidle" }): Promise<unknown>;
	url(): string;
	context(): { cookies(): Promise<{ name: string }[]> };
};

export type BeforeConsentOptions = {
	url: string;
	/** Third-party hosts that are strictly necessary, for example a payment or bot check. */
	allowedHosts?: readonly string[];
	/** Name prefixes of strictly necessary cookies. */
	allowedCookies?: readonly string[];
	/** Requests that must not happen, whatever their host: a self-hosted analytics path. */
	blocked?: readonly (string | RegExp)[];
};

export async function findBeforeConsent(
	page: PageLike,
	options: BeforeConsentOptions,
): Promise<{ requests: string[]; cookies: string[] }> {
	const seen: RequestLike[] = [];
	page.on("request", (request) => seen.push(request));
	await page.goto(options.url, { waitUntil: "networkidle" });
	const host = new URL(page.url()).hostname;
	const allowed = new Set([host, ...(options.allowedHosts ?? [])]);
	const requests = seen
		.filter((request) => {
			const url = new URL(request.url());
			if (!url.protocol.startsWith("http")) return false;
			const blocked = (options.blocked ?? []).some((pattern) =>
				typeof pattern === "string"
					? request.url().includes(pattern)
					: new RegExp(pattern).test(request.url()),
			);
			// Fonts, styles and images are not scripts; anything that can run or report is.
			const active = ["script", "xhr", "fetch", "ping", "document"].includes(
				request.resourceType(),
			);
			return blocked || (active && !allowed.has(url.hostname));
		})
		.map((request) => request.url());
	const cookies = (await page.context().cookies())
		.map((cookie) => cookie.name)
		.filter((name) => !(options.allowedCookies ?? []).some((prefix) => name.startsWith(prefix)));
	return { requests, cookies };
}

export async function expectNothingBeforeConsent(
	page: PageLike,
	options: BeforeConsentOptions,
): Promise<void> {
	const { requests, cookies } = await findBeforeConsent(page, options);
	if (requests.length || cookies.length) {
		throw new Error(
			`Before any consent choice:\n${[
				...requests.map((url) => `  request ${url}`),
				...cookies.map((name) => `  cookie ${name}`),
			].join("\n")}`,
		);
	}
}
