/** The support form's shape, shared by the server and the form. Safe to import in the browser. */
import { z } from "zod";

export const SUPPORT_CATEGORIES = ["Bug", "Question", "Feedback", "Other"] as const;

export function createSupportSchema<const C extends readonly [string, ...string[]]>(categories: C) {
	return z.object({
		name: z.string().trim().min(1, "Enter your name.").max(100),
		email: z.email("Enter a valid email address."),
		category: z.enum(categories),
		message: z
			.string()
			.trim()
			.min(10, "Please add a few more details (at least 10 characters).")
			.max(5000),
		/** Honeypot: render it hidden. A person never fills it. */
		website: z.string().max(200).optional(),
		/** Cloudflare Turnstile token, needed only when the server has a secret key. */
		turnstileToken: z.string().max(4096).optional(),
	});
}

export const supportSchema = createSupportSchema(SUPPORT_CATEGORIES);

export type SupportInput = {
	name: string;
	email: string;
	category: string;
	message: string;
	website?: string;
	turnstileToken?: string;
};
