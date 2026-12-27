import { createHash } from "node:crypto";

/** Git's blob id, computed without a repository. */
export function blobId(content: Buffer): string {
	return createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}
