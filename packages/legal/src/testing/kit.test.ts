/** The package runs its own kit, and its own browser helper is run in test-browser/. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeLegalKit } from "./index";

const root = mkdtempSync(join(tmpdir(), "legal-kit-"));
writeFileSync(join(root, "privacy.txt"), "No third parties.");

describeLegalKit({
	config: {
		companyName: "Acme Tools LLC",
		contactEmail: "legal@acme.test",
		privacyEmail: "privacy@acme.test",
		effectiveDate: "March 3, 2026",
		lastUpdated: "March 3, 2026",
	},
	version: "1.0",
	consent: { categories: [{ id: "analytics" }] },
	audit: { root, privacy: ["privacy.txt"] },
});
