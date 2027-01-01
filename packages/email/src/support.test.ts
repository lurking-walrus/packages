import { afterEach, describe, expect, it, vi } from "vitest";
import { createMailer } from "./mailer";
import { clientIp, createSupportHandler, type SupportHandlerOptions } from "./support";
import { limitKey } from "./support/ip";
import { memorySupportStore, testTransport } from "./testing";

const valid = {
	name: "Ada\r\nBcc: x@demo.dev",
	email: "Ada@Demo.dev",
	category: "Bug",
	message: "<b>Something</b> is broken on the dashboard.",
};
const from = (ip: string) => ({ headers: new Headers({ "x-forwarded-for": ip }) });
const forwarded = { header: "x-forwarded-for", trustedProxyHops: 1 };

function setup(extra: Partial<SupportHandlerOptions> = {}) {
	const transport = testTransport();
	const store = memorySupportStore();
	const handle = createSupportHandler({
		mailer: createMailer({
			brand: { name: "Demo" },
			from: "noreply@demo.dev",
			transport,
		}),
		supportEmail: "support@demo.dev",
		store,
		ipSalt: "s".repeat(32),
		clientIp: forwarded,
		...extra,
	});
	return { handle, transport, store };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("support handler", () => {
	it("stores the request and mails it, escaped, with the sender as reply-to", async () => {
		const { handle, transport, store } = setup();
		expect(await handle(valid, from("203.0.113.1"))).toEqual({ ok: true, emailed: true });
		expect(store.rows[0]?.email).toBe("ada@demo.dev");
		expect(store.rows[0]?.ipHash).not.toContain("203");
		expect(transport.sent[0]).toMatchObject({
			to: "support@demo.dev",
			replyTo: "ada@demo.dev",
			subject: "[Support · Bug] from Ada Bcc: x@demo.dev",
		});
		expect(transport.sent[0]?.html).toContain("&lt;b&gt;Something");
	});

	it("drops a honeypot hit silently", async () => {
		const { handle, transport, store } = setup();
		expect(await handle({ ...valid, website: "x" }, from("1.1.1.1"))).toEqual({
			ok: true,
			emailed: true,
		});
		expect([store.rows.length, transport.sent.length]).toEqual([0, 0]);
	});

	it("refuses invalid input and unknown categories", async () => {
		const { handle } = setup({ categories: ["Privacy"] });
		expect((await handle(valid, from("1.1.1.1"))).ok).toBe(false);
		expect((await handle({ ...valid, category: "Privacy" }, from("1.1.1.1"))).ok).toBe(true);
	});

	it("limits each address, even in parallel", async () => {
		const { handle, store } = setup();
		const results = await Promise.all(
			Array.from({ length: 10 }, (_, i) => handle(valid, from(`198.51.100.${i}`))),
		);
		expect(results.filter((r) => r.ok).length).toBeLessThanOrEqual(3);
		expect(store.rows.length).toBeLessThanOrEqual(3);
	});

	it("limits by the entry the app's own proxy added", async () => {
		const { handle } = setup();
		const results: boolean[] = [];
		for (let i = 0; i < 7; i++) {
			const request = from(`10.0.0.${i}, 203.0.113.9`);
			results.push((await handle({ ...valid, email: `a${i}@demo.dev` }, request)).ok);
		}
		expect(results.filter(Boolean)).toHaveLength(5);
	});

	it("reads the named header and no other", () => {
		const headers = new Headers({
			"x-forwarded-for": "198.51.100.1, 203.0.113.2",
			"cloudfront-viewer-address": "2001:db8::7:52100",
			"x-real-ip": "192.0.2.3",
		});
		expect(clientIp(headers, { header: "CloudFront-Viewer-Address" })).toBe("2001:db8::7");
		expect(clientIp(headers, { header: "x-real-ip" })).toBe("192.0.2.3");
		expect(clientIp(headers, { header: "x-forwarded-for", trustedProxyHops: 2 })).toBe(
			"198.51.100.1",
		);
		expect(clientIp(headers, { header: "true-client-ip" })).toBeUndefined();
		expect(clientIp(headers, { header: "x-forwarded-for", trustedProxyHops: 3 })).toBeUndefined();
		expect(clientIp(new Headers({ "x-real-ip": "a, b" }), { header: "x-real-ip" })).toBeUndefined();
		expect(
			clientIp(new Headers({ "x-real-ip": "[2001:db8::1]:443" }), { header: "x-real-ip" }),
		).toBe("2001:db8::1");
	});

	it("counts IPv6 by its /64, and an IPv4 address written as IPv6 as IPv4", () => {
		const key = limitKey("2001:db8:1:2::1");
		expect(key).toBe("2001:db8:1:2::/64");
		expect(limitKey("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff")).toBe(key);
		expect(limitKey("2001:db8:1:3::1")).not.toBe(key);
		expect(limitKey("::1")).toBe("0:0:0:0::/64");
		expect(limitKey("fe80::1%en0")).toBe("fe80:0:0:0::/64");
		expect(limitKey("::ffff:192.0.2.3")).toBe("192.0.2.3");
		expect(limitKey("192.0.2.3")).toBe("192.0.2.3");
	});

	it("keeps the addresses of one IPv6 /64 under one limit", async () => {
		const { handle } = setup({ clientIp: { header: "x-real-ip" } });
		const send = async (ip: string, i: number) => {
			const headers = new Headers({ "x-real-ip": ip });
			return (await handle({ ...valid, email: `v${i}@demo.dev` }, { headers })).ok;
		};
		const results: boolean[] = [];
		for (let i = 0; i < 7; i++) results.push(await send(`2001:db8:1:2::${i + 1}`, i));
		expect(results.filter(Boolean)).toHaveLength(5);
		expect(await send("2001:db8:1:3::1", 9)).toBe(true);
	});

	it("will not start without a complete choice of header", () => {
		for (const choice of [
			undefined,
			{ header: "" },
			{ header: "x-forwarded-for" },
			{ header: "x-forwarded-for", trustedProxyHops: 0 },
			{ header: "x-real-ip", trustedProxyHops: 1 },
		]) {
			expect(() => setup({ clientIp: choice as SupportHandlerOptions["clientIp"] })).toThrow(
				"clientIp",
			);
		}
	});

	it("reports a missing address and keeps those requests under one shared limit", async () => {
		const onError = vi.fn();
		const { handle } = setup({ clientIp: { header: "x-real-ip" }, onError });
		const results: boolean[] = [];
		for (let i = 0; i < 7; i++) {
			// A different X-Forwarded-For each time, which must make no difference.
			results.push((await handle({ ...valid, email: `a${i}@demo.dev` }, from(`10.0.0.${i}`))).ok);
		}
		expect(results.filter(Boolean)).toHaveLength(5);
		expect(onError).toHaveBeenCalledWith("client-ip", expect.any(Error));
	});

	it("fails closed without a valid Turnstile token", async () => {
		vi.stubGlobal("fetch", async () => Response.json({ success: false }));
		const { handle, store } = setup({ turnstileSecret: "k" });
		expect((await handle(valid, from("1.1.1.1"))).ok).toBe(false);
		expect((await handle({ ...valid, turnstileToken: "t" }, from("1.1.1.1"))).ok).toBe(false);
		expect(store.rows).toHaveLength(0);
	});

	it("still succeeds when the email fails after the request is stored", async () => {
		const onError = vi.fn();
		const { handle, store } = setup({
			onError,
			mailer: {
				delivers: true,
				sendEmail: async () => {
					throw new Error("down");
				},
			},
		});
		expect(await handle(valid, from("1.1.1.1"))).toEqual({ ok: true, emailed: false });
		expect(store.rows).toHaveLength(1);
		expect(onError).toHaveBeenCalledWith("email", expect.any(Error));
	});

	it("says the email did not leave when it is suppressed", async () => {
		const { handle, store } = setup({
			mailer: {
				delivers: true,
				sendEmail: async () => ({ status: "suppressed", reason: "bounce" }),
			},
		});
		expect(await handle(valid, from("1.1.1.1"))).toEqual({ ok: true, emailed: false });
		expect(store.rows).toHaveLength(1);
	});
});
