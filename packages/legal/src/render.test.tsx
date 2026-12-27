/** What the server sends: no banner, no gated content, and the static parts as written. */
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConsentBanner, ConsentGate, ConsentProvider, ConsentScript } from "./client";
import { DisclosureNotice, LegalLinks, LegalPage } from "./ui";

describe("server render", () => {
	it("contains no banner, script or gated content, so hydration cannot flash", () => {
		const html = renderToString(
			<ConsentProvider config={{ categories: [{ id: "analytics" }] }}>
				<ConsentBanner text={{ label: "L", message: "M", acceptAll: "A", rejectAll: "R" }} />
				<ConsentScript category="analytics" src="https://tracker.test/t.js" />
				<ConsentGate category="analytics">gated</ConsentGate>
				<p>page</p>
			</ConsentProvider>,
		);
		expect(html).toBe("<p>page</p>");
	});

	it("renders the static parts with only the app's words", () => {
		const html = renderToString(
			<LegalPage back={{ href: "/", label: "Home" }}>
				<DisclosureNotice link={{ href: "/ai", label: "More" }}>Words</DisclosureNotice>
				<LegalLinks
					label="Legal"
					links={[
						{ href: "/terms", label: "Terms" },
						{ href: "/ai", label: "AI", when: false },
					]}
				/>
			</LegalPage>,
		);
		expect(
			html
				.replace(/<[^>]+>/g, " ")
				.split(/\s+/)
				.filter(Boolean),
		).toEqual(["Home", "Words", "More", "Terms"]);
		expect(html).toContain('<nav aria-label="Legal"');
	});
});
