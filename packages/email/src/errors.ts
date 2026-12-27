/** The message or setting is wrong. Nothing was sent. Never carries the rejected value. */
export class EmailInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "EmailInputError";
	}
}

/** The package is set up in a way that can't send safely. Thrown when the app starts. */
export class EmailConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "EmailConfigError";
	}
}

/**
 * The provider refused the message or could not be reached.
 *
 * The provider's own error is deliberately not attached: SES error messages can name the
 * recipient, and whatever logs this error would then log the address.
 */
export class EmailSendError extends Error {
	constructor(
		/** The provider's error name, for example `MessageRejected`. */
		readonly code: string,
		/** False when the provider may have accepted the message before failing. */
		readonly notSent: boolean,
	) {
		super(`Email not ${notSent ? "sent" : "confirmed as sent"} (${code}).`);
		this.name = "EmailSendError";
	}
}
