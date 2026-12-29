import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
	ConsentBanner,
	ConsentProvider,
	ConsentScript,
	ConsentSettings,
	ConsentSettingsButton,
	TermsDialog,
} from "../src/client";

const config = {
	categories: [{ id: "analytics", cookies: ["_trk"] }],
	legacy: { noticeKeys: ["cookie-notice-dismissed"] },
};

/** An app with no optional category: a notice, replacing one that used localStorage. */
function NoticeApp() {
	return (
		<ConsentProvider config={{ legacy: { noticeKeys: ["cookie-notice-dismissed"] } }}>
			<h1>Page</h1>
			<ConsentBanner text={{ label: "Cookies", message: "Words.", acknowledge: "Got it" }} />
		</ConsentProvider>
	);
}

/** A notice remembered in localStorage. `#local-2` is the same app asking everyone again. */
function LocalNoticeApp({ version }: { version: number }) {
	return (
		<ConsentProvider
			config={{
				storage: "localStorage",
				version,
				legacy: { noticeKeys: ["cookie-notice-dismissed"] },
			}}
		>
			<h1>Page</h1>
			<ConsentBanner text={{ label: "Cookies", message: "Words.", acknowledge: "Got it" }} />
		</ConsentProvider>
	);
}

function App() {
	const [terms, setTerms] = useState(location.hash === "#terms");
	return (
		<ConsentProvider config={config}>
			<ConsentScript category="analytics" src="https://tracker.test/t.js" />
			<main>
				<h1>Page</h1>
				<ConsentSettingsButton>Cookie settings</ConsentSettingsButton>
			</main>
			<ConsentBanner
				text={{
					label: "Cookies",
					message: "Words from the app.",
					acceptAll: "Accept",
					rejectAll: "Reject",
					customize: "Choose",
				}}
			/>
			<ConsentSettings
				text={{
					title: "Your choices",
					save: "Save",
					cancel: "Cancel",
					gpc: "Off because of your browser setting.",
					categories: { analytics: { label: "Statistics", description: "Counts visits." } },
				}}
			/>
			<TermsDialog
				open={terms}
				text={{ title: "Terms changed", agree: "I agree" }}
				documents={[{ href: "/terms", label: "Terms" }]}
				onAgree={() => setTerms(false)}
			/>
		</ConsentProvider>
	);
}

createRoot(document.getElementById("root") as HTMLElement).render(
	location.hash === "#notice" ? (
		<NoticeApp />
	) : location.hash.startsWith("#local") ? (
		<LocalNoticeApp version={location.hash === "#local-2" ? 2 : 1} />
	) : (
		<App />
	),
);
