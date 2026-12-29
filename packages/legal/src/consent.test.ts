import { describe, expect, it } from "vitest";
import {
	consentCookie,
	defineConsent,
	parseConsentValue,
	readConsentRecord,
	resolveConsent,
	serializeConsentValue,
} from "./consent";
import { hasConsent, readConsent } from "./server";

const config = defineConsent({
	categories: [{ id: "analytics" }, { id: "support", honorGpc: false }],
	legacy: {
		noticeKeys: ["old-notice"],
		choiceCookies: [
			{ name: "old_choice", category: "analytics", granted: "granted", denied: "denied" },
		],
	},
});
const headers = (cookie: string, gpc = false) =>
	new Headers(gpc ? { cookie, "sec-gpc": "1" } : { cookie });

describe("consent", () => {
	it("is off and asks when there is no choice", () => {
		const state = readConsent(headers(""), config);
		expect(state.granted).toEqual({ analytics: false, support: false });
		expect(state.needsChoice).toBe(true);
	});

	it("treats an unreadable cookie as no choice", () => {
		for (const value of ["1", "v=abc&analytics=1", "", "analytics=1"]) {
			expect(hasConsent(headers(`consent=${value}`), config, "analytics")).toBe(false);
		}
	});

	it("round-trips a choice", () => {
		const record = { version: 1, decidedAt: 1700, choices: { analytics: true, support: false } };
		expect(parseConsentValue(serializeConsentValue(record))).toEqual(record);
		const cookie = consentCookie(config, record, true);
		expect(cookie).toContain("Max-Age=15552000; SameSite=Lax; Secure");
		const state = readConsent(headers(`a=b; ${cookie.split(";")[0]}`), config);
		expect(state.granted).toEqual({ analytics: true, support: false });
		expect(state.needsChoice).toBe(false);
	});

	it("lets Global Privacy Control override a stored yes, except where the app opted out", () => {
		const state = readConsent(headers("consent=v=1&analytics=1&support=1", true), config);
		expect(state.granted).toEqual({ analytics: false, support: true });
		expect(state.needsChoice).toBe(false);
	});

	it("asks again after a version bump and grants nothing meanwhile", () => {
		const bumped = { ...config, version: 2 };
		const record = readConsentRecord(bumped, "consent=v=1&analytics=1&support=1");
		const state = resolveConsent(bumped, record, false);
		expect(state.granted).toEqual({ analytics: false, support: false });
		expect(state.needsChoice).toBe(true);
	});

	it("asks about a new category and keeps the earlier answers", () => {
		const state = readConsent(headers("consent=v=1&analytics=1"), config);
		expect(state.granted).toEqual({ analytics: true, support: false });
		expect(state.needsChoice).toBe(true);
	});

	it("carries over a choice from the app's old cookie, and prefers the new one", () => {
		expect(hasConsent(headers("old_choice=granted"), config, "analytics")).toBe(true);
		expect(hasConsent(headers("old_choice=denied"), config, "analytics")).toBe(false);
		expect(hasConsent(headers("old_choice=yes"), config, "analytics")).toBe(false);
		expect(
			hasConsent(headers("old_choice=granted; consent=v=1&analytics=0"), config, "analytics"),
		).toBe(false);
		const bumped = { ...config, version: 2 };
		expect(hasConsent(headers("old_choice=granted"), bumped, "analytics")).toBe(false);
	});

	it("rejects a config that would fail quietly", () => {
		expect(() => defineConsent({ categories: [{ id: "necessary" }] })).toThrow();
		expect(() => defineConsent({ categories: [{ id: "a" }, { id: "a" }] })).toThrow();
		expect(() =>
			defineConsent({
				categories: [{ id: "a" }],
				legacy: { choiceCookies: [{ name: "consent", category: "a", granted: "1", denied: "0" }] },
			}),
		).toThrow();
	});
});

describe("where a choice is remembered", () => {
	it("allows localStorage for a notice only, by type and at run time", () => {
		expect(() => defineConsent({ storage: "localStorage" })).not.toThrow();
		expect(() => defineConsent({ storage: "localStorage", categories: [] })).not.toThrow();
		expect(() =>
			// @ts-expect-error a real choice has to reach the server, so it stays in the cookie
			defineConsent({ storage: "localStorage", categories: [{ id: "analytics" }] }),
		).toThrow(/optional categor/);
		expect(() =>
			defineConsent({ storage: "cookie", categories: [{ id: "analytics" }] }),
		).not.toThrow();
	});
});
