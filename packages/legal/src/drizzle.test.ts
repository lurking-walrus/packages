/**
 * Against the real `@kornorg/auth`: the version it checks at sign-up is the one recorded, on
 * the columns this package reads and writes.
 */
import { createAuth } from "@kornorg/auth";
import {
	account,
	rateLimit,
	session,
	signupInvite,
	twoFactor,
	user,
	verification,
} from "@kornorg/auth/schema";
import { authPost, createTestDb } from "@kornorg/auth/testing";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { createTermsStore, StaleTermsVersionError } from "./drizzle";
import { legalAcceptanceTable } from "./schema";
import { needsTermsAcceptance } from "./terms";

const legalAcceptance = legalAcceptanceTable(() => user.id);
const schema = {
	user,
	session,
	account,
	verification,
	rateLimit,
	twoFactor,
	signupInvite,
	legalAcceptance,
};
const baseURL = "http://localhost:3000";

describe("terms store with @kornorg/auth", () => {
	let db: Awaited<ReturnType<typeof createTestDb<typeof schema>>>;
	let userId: string;

	beforeAll(async () => {
		db = await createTestDb({ schema });
		const auth = createAuth({
			db,
			secret: "test-secret-test-secret-test-secret",
			baseURL,
			legalVersion: "1.0",
			requireEmailVerification: false,
			sendEmail: async () => {},
		});
		const response = await authPost(
			auth,
			"/sign-up/email",
			{
				email: "a@acme.test",
				password: "correct horse battery staple",
				name: "A",
				legalAcceptedVersion: "1.0",
				legalAcceptedAt: new Date().toISOString(),
			},
			{ baseURL },
		);
		expect(response.status).toBe(200);
		const [row] = await db.select().from(user);
		userId = row!.id;
	});

	const storeFor = (version: string) =>
		createTermsStore({ db, users: user, version, history: legalAcceptance });

	it("counts the sign-up consent as acceptance", async () => {
		expect(await storeFor("1.0").needsAcceptance(userId)).toBe(false);
	});

	it("asks after a bump, records the new version and keeps the old one", async () => {
		const store = storeFor("2.0");
		expect(await store.needsAcceptance(userId)).toBe(true);
		await expect(store.accept(userId, "1.0")).rejects.toBeInstanceOf(StaleTermsVersionError);
		const record = await store.accept(userId, "2.0");
		const again = await store.accept(userId, "2.0");
		expect(again.legalAcceptedAt).toEqual(record.legalAcceptedAt);
		const [row] = await db.select().from(user).where(eq(user.id, userId));
		expect(needsTermsAcceptance(row!, "2.0")).toBe(false);
		expect((await store.history(userId)).map((h) => h.version)).toEqual(["1.0", "2.0"]);
	});

	it("removes the history with the account", async () => {
		await db.delete(user).where(eq(user.id, userId));
		expect(await db.select().from(legalAcceptance)).toEqual([]);
	});

	it("refuses an unknown user", async () => {
		await expect(storeFor("2.0").accept("nobody", "2.0")).rejects.toThrow("No such user");
	});
});
