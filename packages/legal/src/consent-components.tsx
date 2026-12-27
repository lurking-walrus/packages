import { Button, Checkbox, Label } from "@kornorg/design-system";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useId,
	useMemo,
	useState,
	useSyncExternalStore,
} from "react";
import { type ConsentConfig, type ConsentState, defineConsent } from "./consent";
import { Modal } from "./modal";
import { type ConsentStoreOptions, createConsentStore } from "./store";

type ConsentContextValue = {
	config: ConsentConfig;
	/** null while rendering on the server and during hydration: nothing is shown or loaded. */
	state: ConsentState | null;
	save: (choices: Record<string, boolean>) => void;
	settingsOpen: boolean;
	setSettingsOpen: (open: boolean) => void;
};

const Context = createContext<ConsentContextValue | null>(null);

function useContextValue(): ConsentContextValue {
	const value = useContext(Context);
	if (!value) throw new Error("Wrap this in <ConsentProvider>.");
	return value;
}

const serverSnapshot = () => null;

export type ConsentProviderProps = ConsentStoreOptions & {
	config: ConsentConfig;
	children: ReactNode;
};

export function ConsentProvider({
	config,
	children,
	onRevoke,
	reloadOnRevoke,
}: ConsentProviderProps) {
	// A server component passes a new object on each navigation; compare by content.
	const key = JSON.stringify(config);
	const [store, setStore] = useState(() => ({
		key,
		value: createConsentStore(defineConsent(config), { onRevoke, reloadOnRevoke }),
	}));
	if (store.key !== key) {
		setStore({
			key,
			value: createConsentStore(defineConsent(config), { onRevoke, reloadOnRevoke }),
		});
	}
	const state = useSyncExternalStore<ConsentState | null>(
		store.value.subscribe,
		store.value.snapshot,
		serverSnapshot,
	);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const value = useMemo(
		() => ({ config, state, save: store.value.save, settingsOpen, setSettingsOpen }),
		[config, state, store, settingsOpen],
	);
	return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** True only once the visitor's choice (or the lack of one) has been read and it is a yes. */
export function useConsent(category: string): boolean {
	return useContextValue().state?.granted[category] === true;
}

export function useConsentControls() {
	const { config, state, save, setSettingsOpen } = useContextValue();
	const all = (choice: boolean) =>
		save(Object.fromEntries((config.categories ?? []).map(({ id }) => [id, choice])));
	return {
		state,
		save,
		acceptAll: () => all(true),
		rejectAll: () => all(false),
		openSettings: () => setSettingsOpen(true),
	};
}

/** Renders its children only with consent. For a `<script>`, use `ConsentScript`. */
export function ConsentGate({ category, children }: { category: string; children: ReactNode }) {
	return useConsent(category) ? children : null;
}

/** Adds a script to the page once the category is granted, and never before. */
export function ConsentScript({
	category,
	src,
	code,
	nonce,
	attributes,
}: {
	category: string;
	src?: string;
	/** Inline script text, for a vendor's bootstrap snippet. */
	code?: string;
	nonce?: string;
	attributes?: Record<string, string>;
}) {
	const granted = useConsent(category);
	const id = useId();
	const extra = JSON.stringify(attributes ?? {});
	useEffect(() => {
		if (!granted) return;
		const key = src ?? id;
		const loaded = [...document.querySelectorAll("script[data-legal-script]")].some(
			(node) => node.getAttribute("data-legal-script") === key,
		);
		if (loaded) return;
		const script = document.createElement("script");
		script.setAttribute("data-legal-script", key);
		if (nonce) script.nonce = nonce;
		for (const [name, value] of Object.entries(JSON.parse(extra) as Record<string, string>)) {
			script.setAttribute(name, value);
		}
		if (src) {
			script.async = true;
			script.src = src;
		} else if (code) {
			script.textContent = code;
		}
		document.head.append(script);
	}, [granted, src, code, nonce, extra, id]);
	return null;
}

export type ConsentBannerText = {
	/** Accessible name of the banner region. */
	label: string;
	/** What the banner says, with the app's own link to its cookie page. */
	message: ReactNode;
	/** Notice only (no optional categories). */
	acknowledge?: string;
	/** With optional categories. */
	acceptAll?: string;
	rejectAll?: string;
	/** Opens `<ConsentSettings>`; leave out to offer only accept and reject. */
	customize?: string;
};

export function ConsentBanner({
	text,
	position = "bottom",
	hidden = false,
	className = "",
}: {
	text: ConsentBannerText;
	position?: "bottom" | "top" | "inline";
	/** For a visitor who already agreed some other way. Nothing is granted by hiding it. */
	hidden?: boolean;
	className?: string;
}) {
	const { config, state } = useContextValue();
	const { acceptAll, rejectAll, openSettings, save } = useConsentControls();
	const choice = Boolean(config.categories?.length);
	if (choice && (!text.acceptAll || !text.rejectAll)) {
		throw new Error("ConsentBanner: `text.acceptAll` and `text.rejectAll` are required.");
	}
	if (!choice && !text.acknowledge) {
		throw new Error("ConsentBanner: `text.acknowledge` is required.");
	}
	if (hidden || !state?.needsChoice) return null;

	return (
		<section
			aria-label={text.label}
			className={`legal-banner legal-banner-${position} ${className}`}
			data-legal-banner=""
		>
			<div className="legal-banner-inner">
				<div>{text.message}</div>
				<div className="legal-actions">
					{choice ? (
						<>
							{/* The same style for both answers: refusing is as easy as accepting. */}
							<Button type="button" size="sm" variant="outline" onClick={rejectAll}>
								{text.rejectAll}
							</Button>
							<Button type="button" size="sm" variant="outline" onClick={acceptAll}>
								{text.acceptAll}
							</Button>
							{text.customize ? (
								<Button type="button" size="sm" variant="link" onClick={openSettings}>
									{text.customize}
								</Button>
							) : null}
						</>
					) : (
						<Button type="button" size="sm" onClick={() => save({})}>
							{text.acknowledge}
						</Button>
					)}
				</div>
			</div>
		</section>
	);
}

/** Reopens the choices, for a footer or a privacy page. */
export function ConsentSettingsButton({
	children,
	className = "legal-link-button",
}: {
	children: ReactNode;
	className?: string;
}) {
	const { openSettings } = useConsentControls();
	return (
		<button type="button" className={className} onClick={openSettings} aria-haspopup="dialog">
			{children}
		</button>
	);
}

export type ConsentSettingsText = {
	title: string;
	description?: ReactNode;
	save: string;
	cancel: string;
	/** Keyed by category id. */
	categories: Record<string, { label: string; description?: ReactNode }>;
	/** Shown beside a category Global Privacy Control switched off. */
	gpc: ReactNode;
};

/** The dialog where the choice is made per category and changed later. Render it once. */
export function ConsentSettings({ text }: { text: ConsentSettingsText }) {
	const { config, state, save, settingsOpen, setSettingsOpen } = useContextValue();
	const id = useId();
	const close = () => setSettingsOpen(false);
	return (
		<Modal open={settingsOpen} onCancel={close} labelledBy={`${id}-title`}>
			<h2 id={`${id}-title`} className="legal-dialog-title" tabIndex={-1} data-legal-autofocus="">
				{text.title}
			</h2>
			{text.description ? <div className="legal-muted">{text.description}</div> : null}
			{state ? (
				<SettingsForm
					categories={config.categories ?? []}
					state={state}
					text={text}
					onCancel={close}
					onSave={(choices) => {
						close();
						save(choices);
					}}
				/>
			) : null}
		</Modal>
	);
}

function SettingsForm({
	categories,
	state,
	text,
	onSave,
	onCancel,
}: {
	categories: NonNullable<ConsentConfig["categories"]>;
	state: ConsentState;
	text: ConsentSettingsText;
	onSave: (choices: Record<string, boolean>) => void;
	onCancel: () => void;
}) {
	const id = useId();
	const [choices, setChoices] = useState<Record<string, boolean>>(() => ({ ...state.granted }));
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				onSave(choices);
			}}
		>
			{categories.map((category) => {
				const words = text.categories[category.id];
				if (!words) throw new Error(`ConsentSettings: no text for "${category.id}".`);
				const blocked = state.gpc && category.honorGpc !== false;
				const field = `${id}-${category.id}`;
				return (
					<div key={category.id} className="legal-choice">
						<Checkbox
							id={field}
							checked={choices[category.id] === true}
							disabled={blocked}
							aria-describedby={`${field}-about`}
							onCheckedChange={(value) =>
								setChoices((now) => ({ ...now, [category.id]: value === true }))
							}
						/>
						<div>
							<Label htmlFor={field}>{words.label}</Label>
							<div id={`${field}-about`} className="legal-muted">
								{words.description}
								{blocked ? <div>{text.gpc}</div> : null}
							</div>
						</div>
					</div>
				);
			})}
			<div className="legal-actions legal-actions-end">
				<Button type="button" size="sm" variant="ghost" onClick={onCancel}>
					{text.cancel}
				</Button>
				<Button type="submit" size="sm">
					{text.save}
				</Button>
			</div>
		</form>
	);
}
