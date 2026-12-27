/** The drizzle journal, and whether a sequence of migrations is coherent. No database. */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export interface JournalEntry {
	idx: number;
	tag: string;
	when: number;
}

export interface Migration extends JournalEntry {
	sql: string;
	/** Same value drizzle-orm records in the ledger. */
	hash: string;
}

export function readJournal(dir: string): JournalEntry[] {
	const file = path.join(dir, "meta", "_journal.json");
	if (!existsSync(file)) throw new Error(`${file} is missing`);
	try {
		return JSON.parse(readFileSync(file, "utf8")).entries ?? [];
	} catch (error) {
		throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
	}
}

export function readMigrations(dir: string): Migration[] {
	return readJournal(dir).map((entry) => {
		const sql = readFileSync(path.join(dir, `${entry.tag}.sql`), "utf8");
		return { ...entry, sql, hash: createHash("sha256").update(sql).digest("hex") };
	});
}

interface Snapshot {
	id?: string;
	prevId?: string;
}

function snapshot(dir: string, idx: number): Snapshot | null {
	const file = path.join(dir, "meta", `${String(idx).padStart(4, "0")}_snapshot.json`);
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return null;
	}
}

/**
 * Problems that make drizzle skip a migration or generate a wrong one: duplicate
 * numbers, timestamps that do not rise, files without journal entries, missing
 * snapshots and a broken snapshot chain (two branches numbered from one base).
 */
export function checkSequence(dir: string): { problems: string[]; count: number } {
	const entries = readJournal(dir);
	const problems: string[] = [];
	const tags = new Set<string>();
	for (const [i, entry] of entries.entries()) {
		const prefix = Number(/^(\d+)_/.exec(entry.tag)?.[1] ?? Number.NaN);
		if (prefix !== entry.idx) {
			problems.push(`"${entry.tag}" does not start with its journal idx ${entry.idx}`);
		}
		if (tags.has(entry.tag)) problems.push(`two journal entries share the tag "${entry.tag}"`);
		tags.add(entry.tag);
		const prev = entries[i - 1];
		if (prev && entry.idx <= prev.idx) {
			problems.push(`journal idx ${entry.idx} follows ${prev.idx}: two branches from one base`);
		}
		if (prev && entry.when <= prev.when) {
			problems.push(
				`"${entry.tag}" is not newer than "${prev.tag}". drizzle applies by timestamp, so a ` +
					`database that ran "${prev.tag}" will skip it silently. Raise its "when".`,
			);
		}
		if (!existsSync(path.join(dir, `${entry.tag}.sql`))) {
			problems.push(`the journal names "${entry.tag}" but its .sql file does not exist`);
		}
		const mine = snapshot(dir, entry.idx);
		if (!mine) {
			problems.push(`the snapshot of "${entry.tag}" is missing or unreadable in meta/`);
			continue;
		}
		const parent = prev ? snapshot(dir, prev.idx) : null;
		if (prev && parent && mine.prevId !== parent.id) {
			problems.push(
				`the snapshot of "${entry.tag}" does not follow "${prev.tag}". Rebase onto the main ` +
					`branch and generate it again.`,
			);
		}
	}
	for (const file of readdirSync(dir)) {
		if (file.endsWith(".sql") && !tags.has(file.slice(0, -4))) {
			problems.push(`${file} has no journal entry, so drizzle will never run it`);
		}
	}
	return { problems, count: entries.length };
}

export interface LedgerRow {
	hash: string;
	created_at: string | number;
}

/**
 * What drizzle will do with each file. It runs only those newer than the newest
 * ledger row, so an older file it never recorded is skipped for good.
 */
export function compareLedger<M extends { tag: string; when: number; hash: string }>(
	migrations: M[],
	ledger: LedgerRow[],
): { pending: M[]; skipped: M[]; edited: M[] } {
	const hashes = new Set(ledger.map((row) => row.hash));
	const stamps = new Set(ledger.map((row) => Number(row.created_at)));
	const newest = ledger.length ? Math.max(...stamps) : Number.NEGATIVE_INFINITY;
	const unrecorded = migrations.filter((m) => !hashes.has(m.hash));
	return {
		pending: migrations.filter((m) => m.when > newest),
		skipped: unrecorded.filter((m) => m.when <= newest && !stamps.has(m.when)),
		edited: unrecorded.filter((m) => stamps.has(m.when)),
	};
}
