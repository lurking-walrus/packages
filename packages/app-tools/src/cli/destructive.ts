/**
 * Which migration statements destroy data, and whether someone approved them.
 * A superset of the list the apps' `destructive-migration` pull request check uses.
 */
import { blobId } from "./blob";

/** drizzle cuts a file at this exact text, wherever it stands, and runs each piece on its own. */
const BREAKPOINT = "--> statement-breakpoint";

const TOKEN = {
	lineComment: /--[^\n\r]*/y,
	escapeString: /[eE]'([^'\\]*(?:(?:\\[\s\S]|'')[^'\\]*)*)(?:'|$)/y,
	string: /'([^']*(?:''[^']*)*)(?:'|$)/y,
	identifier: /"[^"]*(?:""[^"]*)*(?:"|$)/y,
	dollar: /\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/y,
	word: /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y,
};

/**
 * One piece of SQL the way Postgres reads it: the statement text without
 * comments, with every quoted name as `""` and every string as `''`, followed by
 * the text of each string and dollar-quoted body, which may be SQL that runs.
 */
function sqlTexts(sql: string): string[] {
	let out = "";
	const nested: string[] = [];
	let i = 0;
	let token = "";
	let inner = "";
	const take = (pattern: RegExp): boolean => {
		pattern.lastIndex = i;
		const match = pattern.exec(sql);
		if (!match) return false;
		token = match[0];
		inner = match[1] ?? "";
		i += token.length;
		return true;
	};
	while (i < sql.length) {
		if (take(TOKEN.lineComment)) {
			out += " ";
		} else if (sql.startsWith("/*", i)) {
			// Postgres nests block comments.
			let depth = 0;
			do {
				if (sql.startsWith("/*", i)) depth++;
				else if (sql.startsWith("*/", i)) depth--;
				else {
					i++;
					continue;
				}
				i += 2;
			} while (depth && i < sql.length);
			out += " ";
		} else if (take(TOKEN.escapeString)) {
			nested.push(inner.replace(/\\([\s\S])/g, "$1").replaceAll("''", "'"));
			out += " '' ";
		} else if (take(TOKEN.string)) {
			nested.push(inner.replaceAll("''", "'"));
			out += " '' ";
		} else if (take(TOKEN.identifier)) {
			out += ' "" ';
		} else if (take(TOKEN.dollar)) {
			const end = sql.indexOf(token, i);
			nested.push(sql.slice(i, end === -1 ? sql.length : end));
			i = end === -1 ? sql.length : end + token.length;
			out += " '' ";
		} else if (take(TOKEN.word)) {
			out += token;
		} else {
			out += sql[i++];
		}
	}
	return [out.replace(/\s+/g, " ").trim(), ...nested.flatMap(sqlTexts)];
}

const NAME = '(?:""|[\\w$\\u0080-\\uffff]+)';
const PATTERNS: [string, RegExp][] = [
	["DROP TABLE", /\bDROP (?:FOREIGN )?TABLE\b/i],
	// COLUMN is optional in both ALTER TABLE forms.
	[
		"DROP COLUMN",
		/\bDROP COLUMN\b|\bALTER (?:FOREIGN )?TABLE\b[^;]*\bDROP (?!(?:CONSTRAINT|TABLE|COLUMN)\b)/i,
	],
	["DROP ATTRIBUTE", /\bDROP ATTRIBUTE\b/i],
	["DROP SCHEMA", /\bDROP SCHEMA\b/i],
	["DROP DATABASE", /\bDROP DATABASE\b/i],
	["DROP OWNED", /\bDROP OWNED\b/i],
	// Dropping one of these with CASCADE drops the columns that use it.
	[
		"DROP ... CASCADE",
		/\bDROP (?:TYPE|DOMAIN|EXTENSION|FUNCTION|PROCEDURE|ROUTINE|AGGREGATE|SEQUENCE|COLLATION|OPERATOR|LANGUAGE|SERVER)\b[^;]*\bCASCADE\b/i,
	],
	["TRUNCATE", /\bTRUNCATE\b(?! ON\b)/i],
	["DELETE FROM", /\bDELETE FROM\b/i],
	["MERGE ... DELETE", /\bTHEN DELETE\b/i],
	[
		"column type change",
		new RegExp(`\\bALTER (?:(?:COLUMN|ATTRIBUTE) )?${NAME} (?:SET DATA )?TYPE\\b`, "i"),
	],
	// SQL built at run time cannot be read here, so a person has to.
	["dynamic SQL (EXECUTE)", /\bEXECUTE\b(?! (?:FUNCTION|PROCEDURE|ON)\b)/i],
];

/** At the top level only: it would leave a later failure half applied and unrecorded. */
const ENDS_TRANSACTION = /(?:^|;) ?(?:COMMIT|ROLLBACK(?! TO\b)|ABORT|END|PREPARE TRANSACTION)\b/i;

const DROPS_NO_DATA = new RegExp(
	`\\bALTER (?:COLUMN )?${NAME} DROP (?:NOT NULL|DEFAULT|IDENTITY|EXPRESSION)\\b`,
	"gi",
);

/**
 * The kinds of statement in one migration's SQL that need approval. Empty when it
 * is additive. It errs towards asking: SQL inside a string counts.
 */
export function destructiveStatements(sql: string): string[] {
	const found = new Set<string>();
	for (const piece of sql.split(BREAKPOINT)) {
		for (const [i, text] of sqlTexts(piece).entries()) {
			// "ON DELETE CASCADE" and a trigger's "BEFORE TRUNCATE" destroy nothing.
			const cleaned = text
				.replace(/\b(BEFORE|AFTER|OF) TRUNCATE\b/gi, " ")
				.replace(DROPS_NO_DATA, " ");
			for (const [name, pattern] of PATTERNS) if (pattern.test(cleaned)) found.add(name);
			if (i === 0 && ENDS_TRANSACTION.test(cleaned)) found.add("ends the transaction");
		}
	}
	return [...found];
}

export function envApprovals(env: NodeJS.ProcessEnv): Set<string> {
	return new Set(
		(env.ALLOW_DESTRUCTIVE_MIGRATIONS ?? "")
			.split(",")
			.map((tag) => tag.trim())
			.filter(Boolean),
	);
}

export interface LabelLookup {
	env: NodeJS.ProcessEnv;
	label: string;
	/** Repository-relative path of the migration file. */
	file: string;
	/** The SQL about to run. */
	sql: string;
	fetch?: typeof fetch;
}

interface Pull {
	merged_at: string | null;
	labels: { name: string }[];
	base: { ref: string; repo: { full_name: string; default_branch: string } };
}

/**
 * Whether the pull request that brought the last change of `file` to the default
 * branch carries the label, and the file about to run is the one at GITHUB_SHA.
 * Needs GITHUB_REPOSITORY, GITHUB_SHA and GITHUB_TOKEN (contents: read,
 * pull-requests: read). Any missing piece or failed call means "not approved".
 */
export async function approvedByLabel(lookup: LabelLookup): Promise<boolean> {
	const { env, label, file, sql } = lookup;
	const repo = env.GITHUB_REPOSITORY;
	const sha = env.GITHUB_SHA;
	const token = env.GITHUB_TOKEN || env.GH_TOKEN;
	if (!repo || !sha || !token) return false;
	const api = env.GITHUB_API_URL || "https://api.github.com";
	const get = async (route: string): Promise<unknown> => {
		const response = await (lookup.fetch ?? fetch)(`${api}/repos/${repo}/${route}`, {
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${token}`,
				"user-agent": "kornorg-app-tools",
			},
			signal: AbortSignal.timeout(30_000),
		});
		if (!response.ok) throw new Error(`GitHub API answered ${response.status}`);
		return response.json();
	};
	// The checkout may be another commit, or edited: approve only what was reviewed.
	const route = file.split("/").map(encodeURIComponent).join("/");
	const reviewed = (await get(`contents/${route}?ref=${encodeURIComponent(sha)}`)) as {
		sha?: string;
	};
	if (reviewed.sha !== blobId(Buffer.from(sql))) return false;
	const commits = (await get(
		`commits?sha=${encodeURIComponent(sha)}&path=${encodeURIComponent(file)}&per_page=1`,
	)) as { sha: string }[];
	const commit = commits[0]?.sha;
	if (!commit) return false;
	const pulls = (await get(`commits/${commit}/pulls?per_page=100`)) as Pull[];
	// A labelled pull request into a feature branch, or a later one that merely
	// contains the commit, did not approve it: the first into the default branch did.
	const [first] = pulls
		.filter(
			({ merged_at, base }) =>
				merged_at &&
				base.ref === base.repo.default_branch &&
				base.repo.full_name.toLowerCase() === repo.toLowerCase(),
		)
		.sort((a, b) => Date.parse(a.merged_at as string) - Date.parse(b.merged_at as string));
	return first?.labels.some((l) => l.name === label) ?? false;
}
