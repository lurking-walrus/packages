// An app's schema file, as `check:packages` runs it through drizzle-kit. Not shipped.
import { createTermsStore } from "@kornorg/legal/drizzle";
import { legalAcceptanceTable } from "@kornorg/legal/schema";
import { pgTable, text } from "drizzle-orm/pg-core";

export const user = pgTable("user", { id: text("id").primaryKey() });

export const legalAcceptance = legalAcceptanceTable(() => user.id);
export const termsStore = createTermsStore;
