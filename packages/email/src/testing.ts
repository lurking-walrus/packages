/**
 * `@kornorg/email/testing`: memory transport and stores, a stand-in SNS signer, and the suite
 * an app runs to prove it wired the package correctly. Never import it from app code.
 */
export {
	memorySendLedger,
	memorySupportStore,
	memorySuppressionStore,
	testTransport,
} from "./testing/memory";
export { createSnsSigner } from "./testing/sns";
export {
	defineEmailSuite,
	type EmailSuiteOptions,
	type EmailSuiteOverrides,
} from "./testing/suite";
