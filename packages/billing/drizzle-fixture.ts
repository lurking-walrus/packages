// An app's schema file, as `check:packages` runs it through drizzle-kit. Not shipped.
import { billingTables } from "@kornorg/billing/schema";
import { pgTable, text } from "drizzle-orm/pg-core";

export const user = pgTable("user", { id: text("id").primaryKey() });

export const { customer, subscription, stripeEvent } = billingTables({ owner: () => user.id });
