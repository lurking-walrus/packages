/**
 * Pure facts about a Postgres connection string. No imports, so the runtime
 * entry point and the CLI can both use it. Nothing here returns the URL or a
 * credential from it.
 */

export type DriverKind = "neon-http" | "node-postgres";

/**
 * The host node-postgres connects to, or "" when it is not a URL (never throws,
 * never echoes). A `host` query value wins over the one in the usual place. A
 * unix socket is a path.
 */
export function hostOf(databaseUrl: string | undefined): string {
	try {
		const { hostname, searchParams } = new URL(databaseUrl ?? "");
		const host = searchParams.getAll("host").at(-1) || decodeURIComponent(hostname);
		return host.toLowerCase().replace(/\.$/, "");
	} catch {
		return "";
	}
}

/** Decided on the host alone, so ".neon.tech" inside a password or path does not count. */
export function isNeonUrl(databaseUrl: string | undefined): boolean {
	return hostOf(databaseUrl).endsWith(".neon.tech");
}

export function isLocalUrl(databaseUrl: string | undefined): boolean {
	const host = hostOf(databaseUrl);
	if (host.startsWith("/")) return true; // unix socket
	return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(host);
}

/**
 * The URL without its TLS settings, and those settings. node-postgres lets them
 * replace its `ssl` option, so with them left in, `sslmode=no-verify` switches
 * certificate checks off and `sslmode=require` drops a custom CA.
 */
export function splitTls(databaseUrl: string): { url: string; tls: Record<string, string> } {
	const parsed = new URL(databaseUrl);
	const tls: Record<string, string> = {};
	for (const [name, value] of [...parsed.searchParams]) {
		if (!/^(ssl|sslmode|sslrootcert|sslcert|sslkey|uselibpqcompat)$/.test(name)) continue;
		tls[name] = value;
		parsed.searchParams.delete(name);
	}
	return { url: parsed.toString(), tls };
}

export function driverFor(databaseUrl: string | undefined): DriverKind {
	return isNeonUrl(databaseUrl) ? "neon-http" : "node-postgres";
}

export function isLambdaRuntime(env: Record<string, string | undefined>): boolean {
	return Boolean(env.AWS_LAMBDA_FUNCTION_NAME);
}

/**
 * A TCP pool in Lambda opens a connection per concurrent invocation and exhausts
 * the database's limit, so it is refused at boot. Returns the error message, or
 * null when the combination is fine.
 */
export function serverlessDriverError(input: {
	databaseUrl: string | undefined;
	isLambda: boolean;
}): string | null {
	if (!input.isLambda || isNeonUrl(input.databaseUrl)) return null;
	return (
		"This build is running in Lambda with a non-Neon DATABASE_URL, which would open a TCP " +
		"connection pool per concurrent invocation. Point DATABASE_URL at a *.neon.tech host so " +
		"the serverless HTTP driver is used."
	);
}

/**
 * Whether `databaseUrl` names one of `hosts`. An entry is a full host name or a
 * Neon endpoint id (`ep-…`). Neon's direct and `-pooler` hosts are one database, so
 * either form matches both.
 */
export function matchesHost(databaseUrl: string | undefined, hosts: readonly string[]): boolean {
	const direct = (name: string) => name.toLowerCase().replace(/^(ep-[^.]*)-pooler(?=\.|$)/, "$1");
	const host = direct(hostOf(databaseUrl));
	if (!host) return false;
	return hosts.some((entry) => {
		const wanted = direct(entry);
		return wanted === host || (wanted.startsWith("ep-") && wanted === host.split(".")[0]);
	});
}
