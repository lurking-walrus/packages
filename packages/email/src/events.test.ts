import { describe, expect, it, vi } from "vitest";
import { EmailConfigError } from "./errors";
import { createSesWebhookHandler, isSnsUrl, verifySnsSignature } from "./events";
import { createSnsSigner, memorySuppressionStore } from "./testing";
import { createUnsubscribeHandler, createUnsubscribeToken } from "./unsubscribe";

const TopicArn = "arn:aws:sns:us-east-1:123456789012:demo-email";
const signer = createSnsSigner();

const bounce = (bounceType: string) =>
	JSON.stringify({
		notificationType: "Bounce",
		bounce: { bounceType, bouncedRecipients: [{ emailAddress: "Ada <Ada@demo.dev>" }] },
	});

function setup() {
	const suppressions = memorySuppressionStore();
	const confirm = vi.fn(async () => {});
	const handler = createSesWebhookHandler({
		topicArns: [TopicArn],
		suppressions,
		getCertificate: signer.getCertificate,
		confirmSubscription: confirm,
	});
	const post = (body: unknown) =>
		handler(
			new Request("https://demo.dev/api/email/events", {
				method: "POST",
				body: JSON.stringify(body),
			}),
		);
	return { suppressions, confirm, post };
}

describe("SES webhook", () => {
	it("suppresses a permanent bounce and ignores a temporary one", async () => {
		const { post, suppressions } = setup();
		expect((await post(signer.sign({ TopicArn, Message: bounce("Transient") }))).status).toBe(200);
		expect(suppressions.entries).toHaveLength(0);
		await post(signer.sign({ TopicArn, Message: bounce("Permanent") }));
		expect(suppressions.entries).toEqual([{ email: "ada@demo.dev", reason: "bounce", list: "" }]);
	});

	it("suppresses a complaint published by a configuration set", async () => {
		const { post, suppressions } = setup();
		const Message = JSON.stringify({
			eventType: "Complaint",
			complaint: { complainedRecipients: [{ emailAddress: "bo@demo.dev" }] },
		});
		await post(signer.sign({ TopicArn, Message }));
		expect(suppressions.entries[0]?.reason).toBe("complaint");
	});

	it("refuses another topic, a bad signature and an old message", async () => {
		const { post, suppressions } = setup();
		const Message = bounce("Permanent");
		const other = signer.sign({ TopicArn: `${TopicArn}-other`, Message });
		const tampered = { ...signer.sign({ TopicArn }), Message };
		const forged = createSnsSigner().sign({ TopicArn, Message });
		const old = signer.sign({ TopicArn, Message, Timestamp: "2000-01-01T00:00:00.000Z" });
		for (const body of [other, tampered, forged, old]) {
			expect((await post(body)).status).toBe(403);
		}
		expect((await post("nonsense")).status).toBe(400);
		expect(suppressions.entries).toHaveLength(0);
	});

	it("confirms a subscription only for an SNS URL", async () => {
		const { post, confirm } = setup();
		const Type = "SubscriptionConfirmation";
		const bad = signer.sign({ TopicArn, Type, Token: "t", SubscribeURL: "https://evil.dev/" });
		expect((await post(bad)).status).toBe(400);
		const SubscribeURL = "https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription";
		await post(signer.sign({ TopicArn, Type, Token: "t", SubscribeURL }));
		expect(confirm).toHaveBeenCalledExactlyOnceWith(SubscribeURL);
	});

	it("fetches certificates only from SNS", async () => {
		const get = vi.fn(signer.getCertificate);
		for (const SigningCertURL of [
			"https://evil.dev/a.pem",
			"http://sns.us-east-1.amazonaws.com/a.pem",
			"https://sns.us-east-1.amazonaws.com.evil.dev/a.pem",
			"https://bucket.s3.amazonaws.com/a.pem",
		]) {
			const signed = { ...signer.sign({ TopicArn }), SigningCertURL };
			expect(await verifySnsSignature(signed, get)).toBe(false);
		}
		expect(get).not.toHaveBeenCalled();
		expect(isSnsUrl("https://user@sns.us-east-1.amazonaws.com/")).toBe(false);
	});

	it("needs a topic", () => {
		expect(() =>
			createSesWebhookHandler({ topicArns: [], suppressions: memorySuppressionStore() }),
		).toThrow(EmailConfigError);
	});
});

describe("unsubscribe route", () => {
	it("changes nothing on GET and unsubscribes on POST", async () => {
		const secret = "s".repeat(32);
		const suppressions = memorySuppressionStore();
		const onUnsubscribe = vi.fn(async () => {});
		const route = createUnsubscribeHandler({ secret, suppressions, onUnsubscribe });
		const token = createUnsubscribeToken(secret, { email: "a@demo.dev", list: "digest" });
		const url = `https://demo.dev/api/unsubscribe?token=${token}`;
		expect((await route.GET(new Request(url))).status).toBe(200);
		expect(suppressions.entries).toHaveLength(0);
		expect((await route.POST(new Request(url, { method: "POST" }))).status).toBe(200);
		expect(suppressions.entries[0]).toMatchObject({ list: "digest", reason: "unsubscribe" });
		expect(onUnsubscribe).toHaveBeenCalledOnce();
		const bad = new Request("https://demo.dev/api/unsubscribe?token=x", { method: "POST" });
		expect((await route.POST(bad)).status).toBe(400);
	});
});
