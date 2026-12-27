#!/usr/bin/env node
/** `kornorg-legal audit`: exit 1 when a service in use is not named on the privacy page. */
import { parseArgs } from "node:util";
import { auditThirdParties } from "./audit";

const usage =
	"Usage: kornorg-legal audit [--root <dir>] [--privacy <file>]... [--ignore <service>]... [--json]";

try {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			root: { type: "string" },
			privacy: { type: "string", multiple: true },
			ignore: { type: "string", multiple: true },
			json: { type: "boolean" },
		},
	});
	if (positionals[0] !== "audit" || positionals.length > 1) throw new Error(usage);
	const result = auditThirdParties(values);
	if (values.json) {
		console.log(JSON.stringify(result, null, 2));
	} else {
		console.log(`Privacy text read from: ${result.privacy.join(", ")}`);
		for (const finding of result.findings) {
			console.log(`${finding.mentioned ? "named  " : "MISSING"} ${finding.service}`);
			if (!finding.mentioned) {
				for (const line of finding.evidence) console.log(`          ${line}`);
			}
		}
		console.log(
			result.missing.length
				? `${result.missing.length} service(s) in use are not named. Edit the privacy page, or pass --ignore for one that receives no data.`
				: "Every detected service is named.",
		);
	}
	process.exitCode = result.missing.length ? 1 : 0;
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 2;
}
