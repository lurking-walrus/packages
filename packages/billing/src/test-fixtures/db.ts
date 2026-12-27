/** The package's own tests: the exported tables in an in-memory Postgres. */
import { PGlite } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { pgTable, text } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { type CreateBillingOptions, createBilling } from "../billing";
import { billingTables } from "../schema";
import { createFakeStripe } from "../testing";

export const user = pgTable("user", { id: text("id").primaryKey() });
export const tables = billingTables({ owner: () => user.id });

export async function setup(options: Partial<CreateBillingOptions> = {}) {
	const client = new PGlite();
	const schema = { user, ...tables };
	const db = drizzle({ client, schema });
	const statements = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema));
	for (const statement of statements) await client.exec(statement);
	await db.insert(user).values([{ id: "u1" }, { id: "u2" }]);

	const fake = createFakeStripe();
	const logger = { error: () => {}, warn: () => {} };
	const billing = createBilling({
		db,
		tables,
		app: "test-app",
		stripe: fake.stripe,
		webhookSecret: fake.webhookSecret,
		plans: { pro: ["price_pro", "price_pro_old", undefined] },
		logger,
		...options,
	});

	async function subscribed(ownerId = "u1", priceId = "price_pro") {
		const customerId = await billing.getOrCreateCustomer({ id: ownerId });
		const sub = fake.subscribe(customerId, { priceId });
		await billing.processEvent(fake.events.subscription("created", sub));
		return { customerId, sub };
	}
	const rows = () => db.select().from(tables.subscription);
	return { db, client, fake, billing, logger, subscribed, rows };
}
