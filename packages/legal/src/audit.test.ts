import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { auditThirdParties } from "./audit";

const root = mkdtempSync(join(tmpdir(), "legal-audit-"));
const put = (file: string, text: string) => {
	mkdirSync(dirname(join(root, file)), { recursive: true });
	writeFileSync(join(root, file), text);
};
afterAll(() => rmSync(root, { recursive: true, force: true }));

put(
	"package.json",
	JSON.stringify({
		dependencies: { stripe: "1", "@sentry/nextjs": "1", "@aws-sdk/client-sesv2": "1" },
		devDependencies: { openai: "1" },
	}),
);
put("node_modules/posthog-js/package.json", JSON.stringify({ dependencies: { twilio: "1" } }));
put(".env.example", "ANTHROPIC_API_KEY=\n# RESEND_API_KEY=\n");
put("src/app/layout.tsx", `<Script src="https://www.googletagmanager.com/gtag/js" />`);
put(
	"src/app/(legal)/privacy/page.tsx",
	`// Sentry is mentioned only in a comment
import { anthropicStuff } from "./anthropic";
export default () => <p>Payments by Stripe. Hosting by Amazon Web Services. Laws we obey.</p>;`,
);

describe("third-party audit", () => {
	it("lists what is used and not named on the privacy page", () => {
		const result = auditThirdParties({ root });
		expect(result.missing.map((f) => f.service).sort()).toEqual([
			"Anthropic",
			"Google Analytics",
			"Sentry",
		]);
		expect(result.findings.map((f) => f.service)).toContain("Stripe");
		expect(result.findings.map((f) => f.service)).not.toContain("OpenAI");
		expect(result.findings.map((f) => f.service)).not.toContain("Twilio");
	});

	it("honours ignore and fails without a privacy page", () => {
		const result = auditThirdParties({ root, ignore: ["Sentry", "Anthropic", "Google Analytics"] });
		expect(result.missing).toEqual([]);
		const empty = mkdtempSync(join(tmpdir(), "legal-audit-"));
		expect(() => auditThirdParties({ root: empty })).toThrow("--privacy");
		rmSync(empty, { recursive: true });
	});
});
