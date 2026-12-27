/** The package runs its own kit, and its own browser helper is run in test-browser/. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { configFailures, describeLegalKit } from "./index";

const root = mkdtempSync(join(tmpdir(), "legal-kit-"));
writeFileSync(join(root, "privacy.txt"), "No third parties.");

describeLegalKit({
	config: {
		companyName: "Acme Tools LLC",
		contactEmail: "legal@acme.test",
		privacyEmail: "privacy@acme.test",
		effectiveDate: "March 3, 2026",
		lastUpdated: "March 3, 2026",
	},
	version: "1.0",
	consent: { categories: [{ id: "analytics" }] },
	audit: { root, privacy: ["privacy.txt"] },
});

const unfilled = {
	companyName: "Your Company",
	contactEmail: "legal@example.com",
	privacyEmail: "",
	effectiveDate: "January 1, 2026",
	lastUpdated: "March 3, 2026",
};

describe("an unfilled template", () => {
	const fields = (template?: boolean) =>
		configFailures({ config: unfilled, template }).map((p) => p.field);

	it("fails by default", () => {
		expect(fields()).toEqual(["privacyEmail", "companyName", "contactEmail", "effectiveDate"]);
		expect(fields(false)).toEqual(fields());
	});

	it("reports placeholders with `template`, and still fails on a missing value", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(fields(true)).toEqual(["privacyEmail"]);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("companyName, contactEmail, effectiveDate"),
		);
		warn.mockRestore();
	});
});
