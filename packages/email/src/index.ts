/** `@kornorg/email`: server only. The client-safe form schema is `./support/schema`. */
export { EmailConfigError, EmailInputError, EmailSendError } from "./errors";
export {
	createSesWebhookHandler,
	isSnsUrl,
	type SnsMessage,
	snsStringToSign,
	suppressionsFromSesEvent,
	verifySnsSignature,
} from "./events";
export { singleLine } from "./headers";
export {
	createMailer,
	type EmailEvent,
	type Mailer,
	type MailerOptions,
	type SendEmailInput,
	type SendResult,
	UNSUBSCRIBE_PLACEHOLDER,
} from "./mailer";
export {
	drizzleSendLedger,
	drizzleSuppressionStore,
	type SendLedger,
	type Suppression,
	type SuppressionReason,
	type SuppressionStore,
	suppressionFor,
} from "./stores";
export { type Brand, type EmailBlock, escapeHtml, htmlToText, renderEmail } from "./templates";
export {
	consoleTransport,
	fileTransport,
	type OutgoingEmail,
	regionFromIdentityArn,
	type SesClientLike,
	type SesTransportOptions,
	sesTransport,
	type Transport,
} from "./transports";
export {
	createUnsubscribeHandler,
	createUnsubscribeToken,
	readUnsubscribeToken,
	type UnsubscribeSecret,
} from "./unsubscribe";
