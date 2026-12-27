/** `@kornorg/email/support`: the support form's server side. */
export {
	createSupportHandler,
	type SupportHandlerOptions,
	type SupportRateLimit,
	type SupportResult,
} from "./support/handler";
export { type ClientIpSource, clientIp } from "./support/ip";
export {
	createSupportSchema,
	SUPPORT_CATEGORIES,
	type SupportInput,
	supportSchema,
} from "./support/schema";
export { drizzleSupportStore, type SupportRow, type SupportStore } from "./support/store";
