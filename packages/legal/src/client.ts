/**
 * The interactive parts. Every word shown comes in through `text`; the package ships none.
 */
export {
	ConsentBanner,
	type ConsentBannerText,
	ConsentGate,
	ConsentProvider,
	type ConsentProviderProps,
	ConsentScript,
	ConsentSettings,
	ConsentSettingsButton,
	type ConsentSettingsText,
	useConsent,
	useConsentControls,
} from "./consent-components";
export {
	TermsDialog,
	type TermsDialogProps,
	type TermsDialogText,
	useTermsAgreement,
} from "./terms-components";
