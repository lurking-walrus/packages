import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { type SnsMessage, snsStringToSign } from "../events";

/**
 * A throwaway signer standing in for SNS. Pass `getCertificate` to `createSesWebhookHandler`
 * in a test, then post the messages `sign` returns.
 */
export function createSnsSigner() {
	const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
	return {
		getCertificate: async () => pem,
		sign(fields: Partial<SnsMessage> & { TopicArn: string }): SnsMessage {
			const message: SnsMessage = {
				Type: "Notification",
				MessageId: randomUUID(),
				Message: "{}",
				Timestamp: new Date().toISOString(),
				SignatureVersion: "2",
				SigningCertURL: "https://sns.us-east-1.amazonaws.com/test.pem",
				Signature: "",
				...fields,
			};
			message.Signature = createSign("RSA-SHA256")
				.update(snsStringToSign(message), "utf8")
				.sign(privateKey, "base64");
			return message;
		},
	};
}
