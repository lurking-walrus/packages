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
import { type CheckLegalConfigOptions, checkLegalConfig } from "../config";
import { type ConsentConfig, defineConsent, resolveConsent } from "../consent";
import { readConsent } from "../server";

export { type AuditOptions, auditThirdParties, SERVICES, type Service } from "../audit";

export type LegalKitOptions = {
	config: object;
	configCheck?: CheckLegalConfigOptions;
	/** The app's `LEGAL_VERSION`. */
	version: string;
	consent: ConsentConfig;
	/** `false` skips the third-party audit. */
	audit?: AuditOptions | false;
};

export function describeLegalKit(options: LegalKitOptions): void {
	const { consent } = options;
	describe("@kornorg/legal wiring", () => {
		it("has no missing or placeholder value in the legal config", () => {
			expect(checkLegalConfig(options.config, options.configCheck)).toEqual([]);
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
