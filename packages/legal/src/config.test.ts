import { describe, expect, it } from "vitest";
import { checkLegalConfig, defineLegalConfig } from "./config";
import { needsTermsAcceptance, termsAcceptance } from "./terms";

const filled = defineLegalConfig({
	companyName: "Acme Tools LLC",
	contactEmail: "legal@acme.test",
	privacyEmail: "privacy@acme.test",
	effectiveDate: "March 3, 2026",
	lastUpdated: "March 3, 2026",
	registeredAddress: "Available on written request by email.",
	aiSubprocessors: ["Anthropic"],
});

describe("legal config", () => {
	it("accepts a filled config", () => {
		expect(checkLegalConfig(filled)).toEqual([]);
	});

	it("reports placeholders, including nested ones, and missing fields", () => {
		const problems = checkLegalConfig({
			companyName: "Your Company LLC",
			contactEmail: "legal@example.com",
			privacyEmail: "",
			effectiveDate: "January 1, 2026",
			lastUpdated: "TBD",
			extra: ["someone@site.example"],
		});
		expect(problems.map((p) => `${p.field}:${p.problem}`).sort()).toEqual([
			"companyName:placeholder",
			"contactEmail:placeholder",
			"effectiveDate:placeholder",
			"extra.0:placeholder",
			"lastUpdated:placeholder",
			"privacyEmail:missing",
		]);
	});

	it("takes an app's own placeholders, required fields and exceptions", () => {
		expect(
			checkLegalConfig(filled, { placeholders: [filled.registeredAddress], required: ["venue"] }),
		).toEqual([
			{ field: "venue", problem: "missing" },
			{ field: "registeredAddress", problem: "placeholder" },
		]);
		expect(checkLegalConfig({ ...filled, note: "TODO" }, { allow: ["note"] })).toEqual([]);
	});
});

describe("terms version", () => {
	it("needs acceptance unless exactly this version was accepted", () => {
		expect(needsTermsAcceptance({ legalAcceptedVersion: "2" }, "2")).toBe(false);
		expect(needsTermsAcceptance({ legalAcceptedVersion: "1" }, "2")).toBe(true);
		expect(needsTermsAcceptance({ legalAcceptedVersion: null }, "2")).toBe(true);
		expect(needsTermsAcceptance({}, "2")).toBe(true);
		expect(() => needsTermsAcceptance({}, "")).toThrow();
		expect(() => termsAcceptance("")).toThrow();
	});
});
