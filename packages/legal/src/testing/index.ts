/**
 * The checks an app runs in its own Vitest suite to prove the legal kit is wired:
 *
 *   // src/__tests__/legal.test.ts
 *   describeLegalKit({ config: legalConfig, version: LEGAL_VERSION, consent: consentConfig });
 *
 * The browser check (nothing loads before consent) is in `./testing/browser`.
 */
import { describe, expect, it } from "vitest";
import { type AuditOptions, auditThirdParties } from "../audit";
import { type CheckLegalConfigOptions, type ConfigProblem, checkLegalConfig } from "../config";
import { type ConsentConfig, defineConsent, resolveConsent } from "../consent";
import { readConsent } from "../server";

export { type AuditOptions, auditThirdParties, SERVICES, type Service } from "../audit";

export type LegalKitOptions = {
	config: object;
	configCheck?: CheckLegalConfigOptions;
	/**
	 * For a template repository whose config is not filled in yet: placeholder values are
	 * reported as a warning instead of failing. Missing values still fail. Derive it from
	 * something a generated app changes (see the README), or every app inherits it.
	 */
	template?: boolean;
	/** The app's `LEGAL_VERSION`. */
	version: string;
	consent: ConsentConfig;
	/** `false` skips the third-party audit. */
	audit?: AuditOptions | false;
};

/** The config problems that fail the suite. With `template`, placeholders are only reported. */
export function configFailures({
	config,
	configCheck,
	template,
}: Pick<LegalKitOptions, "config" | "configCheck" | "template">): ConfigProblem[] {
	const problems = checkLegalConfig(config, configCheck);
	if (template !== true) return problems;
	const unfilled = problems.filter((p) => p.problem === "placeholder").map((p) => p.field);
	if (unfilled.length) {
		console.warn(
			`Legal config is an unfilled template. Placeholder values: ${unfilled.join(", ")}`,
		);
	}
	return problems.filter((p) => p.problem !== "placeholder");
}

export function describeLegalKit(options: LegalKitOptions): void {
	const { consent } = options;
	describe("@kornorg/legal wiring", () => {
		it("has no missing or placeholder value in the legal config", () => {
			expect(configFailures(options)).toEqual([]);
		});

		it("has a terms version", () => {
			expect(options.version.trim()).not.toBe("");
		});

		it("grants no optional category before a choice", () => {
			defineConsent(consent);
			const state = readConsent(new Headers(), consent);
			expect(Object.values(state.granted).filter(Boolean)).toEqual([]);
			expect(state.needsChoice).toBe(true);
		});

		it("honours Global Privacy Control over a stored yes", () => {
			const choices = Object.fromEntries((consent.categories ?? []).map(({ id }) => [id, true]));
			const record = { version: consent.version ?? 1, decidedAt: 1, choices };
			const state = resolveConsent(consent, record, true);
			for (const category of consent.categories ?? []) {
				expect(state.granted[category.id]).toBe(category.honorGpc === false);
			}
		});

		it.runIf(options.audit !== false)("names every detected service on the privacy page", () => {
			expect(auditThirdParties(options.audit || {}).missing).toEqual([]);
		});
	});
}
