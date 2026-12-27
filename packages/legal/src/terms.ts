/**
 * Terms versions. The two fields are the ones `@kornorg/auth` keeps on its `user` table and
 * checks at sign-up, so one version string drives both the sign-up gate and the re-prompt.
 */

export type TermsAcceptance = {
	legalAcceptedVersion: string;
	legalAcceptedAt: Date;
};

export type AccountAcceptance = {
	legalAcceptedVersion?: string | null | undefined;
};

/**
 * True unless the account accepted exactly this version. An account object that lacks the
 * field (a query that did not select it) counts as not accepted.
 */
export function needsTermsAcceptance(account: AccountAcceptance, currentVersion: string): boolean {
	if (!currentVersion) throw new Error("needsTermsAcceptance: the current version is empty.");
	return account.legalAcceptedVersion !== currentVersion;
}

/** What to store. Call it on the server, so the time is the server's. */
export function termsAcceptance(version: string, at: Date = new Date()): TermsAcceptance {
	if (!version) throw new Error("termsAcceptance: the version is empty.");
	return { legalAcceptedVersion: version, legalAcceptedAt: at };
}
