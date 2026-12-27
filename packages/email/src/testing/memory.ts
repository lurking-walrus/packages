import { normalizeAddress } from "../headers";
import type { SendLedger, Suppression, SuppressionStore } from "../stores";
import type { SupportRow, SupportStore } from "../support/store";
import type { OutgoingEmail, Transport } from "../transports";

/** Keeps every message instead of sending it. */
export function testTransport(): Transport & { sent: OutgoingEmail[] } {
	const sent: OutgoingEmail[] = [];
	return {
		local: true,
		sent,
		async send(message) {
			sent.push(message);
			return { messageId: `test-${sent.length}` };
		},
	};
}

export function memorySuppressionStore(): SuppressionStore & { entries: Suppression[] } {
	const entries: Suppression[] = [];
	return {
		entries,
		async find(email) {
			return entries.filter((e) => e.email === normalizeAddress(email));
		},
		async add({ email, reason, list = "" }) {
			const entry = { email: normalizeAddress(email), reason, list };
			if (!entries.some((e) => e.email === entry.email && e.reason === reason && e.list === list)) {
				entries.push(entry);
			}
		},
		async remove(email, filter = {}) {
			for (let i = entries.length - 1; i >= 0; i--) {
				const e = entries[i] as Suppression;
				if (
					e.email === normalizeAddress(email) &&
					(filter.list === undefined || e.list === filter.list) &&
					(filter.reason === undefined || e.reason === filter.reason)
				) {
					entries.splice(i, 1);
				}
			}
		},
	};
}

export function memorySendLedger(): SendLedger & { keys: Map<string, "sending" | "sent"> } {
	const keys = new Map<string, "sending" | "sent">();
	return {
		keys,
		async claim(key) {
			if (keys.has(key)) return false;
			keys.set(key, "sending");
			return true;
		},
		async markSent(key) {
			keys.set(key, "sent");
		},
		async release(key) {
			keys.delete(key);
		},
	};
}

export function memorySupportStore(): SupportStore & {
	rows: (SupportRow & { id: string; createdAt: Date })[];
} {
	const rows: (SupportRow & { id: string; createdAt: Date })[] = [];
	let next = 0;
	return {
		rows,
		async insert(row) {
			const id = String(++next);
			rows.push({ ...row, id, createdAt: new Date() });
			return id;
		},
		async count(by, since) {
			return rows.filter(
				(r) =>
					r.createdAt >= since && ("ipHash" in by ? r.ipHash === by.ipHash : r.email === by.email),
			).length;
		},
		async delete(id) {
			const i = rows.findIndex((r) => r.id === id);
			if (i >= 0) rows.splice(i, 1);
		},
	};
}
