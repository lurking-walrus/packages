/**
 * `@kornorg/legal`: the behaviour behind cookie consent, terms acceptance and legal pages.
 * This entry is plain TypeScript, safe in the browser and on the server. Components are in
 * `./client` and `./ui`.
 */

export {
	type CheckLegalConfigOptions,
	type ConfigProblem,
	checkLegalConfig,
	defineLegalConfig,
	type LegalConfig,
} from "./config";
export {
	type ConsentCategory,
	type ConsentConfig,
	type ConsentRecord,
	type ConsentState,
	consentCookie,
	consentCookieName,
	defineConsent,
	type LegacyChoiceCookie,
	parseConsentValue,
	readConsentRecord,
	resolveConsent,
	serializeConsentValue,
} from "./consent";
export {
	type AccountAcceptance,
	needsTermsAcceptance,
	type TermsAcceptance,
	termsAcceptance,
} from "./terms";
