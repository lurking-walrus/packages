/** The Drizzle stores against a real Postgres (PGlite), and the suite apps run. */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMailer } from "./mailer";
import { drizzleSendLedger, drizzleSuppressionStore } from "./stores";
import { drizzleSupportStore } from "./support/store";
import { defineEmailSuite } from "./testing";
import { createUnsubscribeHandler } from "./unsubscribe";

const client = new PGlite();
const db = drizzle(client);
const suppressions = drizzleSuppressionStore(db);
const ledger = drizzleSendLedger(db);
const secret = "s".repeat(32);

beforeAll(async () => {
	await client.exec(`
		create table email_suppression (email text not null, list text not null default '',
			reason text not null, created_at timestamp not null, primary key (email, list, reason));
		create table email_send (key text primary key, status text not null, message_id text,
			created_at timestamp not null);
		create table support_request (id text primary key, name text not null, email text not null,
			category text not null, message text not null, ip_hash text not null,
			created_at timestamp not null);
	`);
});
afterAll(async () => {
	await client.close();
});

describe("drizzle stores", () => {
	it("keeps suppressions once, case-insensitively", async () => {
		await suppressions.add({ email: "A@demo.dev", reason: "bounce" });
		await suppressions.add({ email: "a@demo.dev", reason: "bounce" });
		await suppressions.add({ email: "a@demo.dev", reason: "unsubscribe", list: "digest" });
		expect(await suppressions.find("a@DEMO.dev")).toHaveLength(2);
		await suppressions.remove("a@demo.dev", { reason: "bounce" });
		expect(await suppressions.find("a@demo.dev")).toEqual([
			{ email: "a@demo.dev", list: "digest", reason: "unsubscribe" },
		]);
	});

	it("lets one of two callers claim a key", async () => {
		const claims = await Promise.all([ledger.claim("k"), ledger.claim("k")]);
		expect(claims.filter(Boolean)).toHaveLength(1);
		await ledger.markSent("k", "m");
		await ledger.release("k");
		expect(await ledger.claim("k")).toBe(true);
	});

	it("counts support requests in a window", async () => {
		const store = drizzleSupportStore(db);
		const id = await store.insert({
			name: "A",
			email: "a@demo.dev",
			category: "Bug",
			message: "m",
			ipHash: "h",
		});
		const since = new Date(Date.now() - 60_000);
		expect(await store.count({ email: "a@demo.dev" }, since)).toBe(1);
		expect(await store.count({ ipHash: "h" }, since)).toBe(1);
		await store.delete(id);
		expect(await store.count({ ipHash: "h" }, since)).toBe(0);
	});
});

defineEmailSuite({
	createMailer: (overrides) =>
		createMailer({
			brand: { name: "Demo" },
			suppressions,
			ledger,
			unsubscribe: { url: "https://demo.dev/api/unsubscribe", secret },
			...overrides,
		}),
	unsubscribe: { POST: createUnsubscribeHandler({ secret, suppressions }).POST, suppressions },
	ledger,
});
