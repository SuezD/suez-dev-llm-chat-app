import { describe, expect, it } from "vitest";
import { normalizeChatStream } from "../src/stream";

function fromChunks(chunks: Uint8Array[]) {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(chunk);
			controller.close();
		},
	});
}

const encode = (text: string) => new TextEncoder().encode(text);

describe("normalizeChatStream", () => {
	it("converts chat completion deltas into the existing response format", async () => {
		const upstream = [
			'data: {"choices":[{"delta":{"role":"assistant"}}]}',
			'data: {"choices":[{"delta":{"reasoning_content":"internal"}}]}',
			'data: {"choices":[{"delta":{"content":"Hello 🌍"}}]}',
			'data: {"choices":[{"delta":{"content":"!"}}]}',
			'data: {"choices":[]}',
			'data: [DONE]',
		].join("\r\n\r\n") + "\r\n\r\n";
		// Split all byte boundaries, including CRLF and multibyte characters.
		const chunks = Array.from(encode(upstream), byte => Uint8Array.of(byte));
		const output = await new Response(normalizeChatStream(fromChunks(chunks))).text();
		expect(output).toBe('data: {"response":"Hello 🌍"}\n\ndata: {"response":"!"}\n\ndata: [DONE]\n\n');
	});

	it("preserves legacy Workers AI response chunks and flushes the final event", async () => {
		const output = await new Response(normalizeChatStream(fromChunks([
			encode('data: {"response":"Hello"}\n\ndata: [DONE]'),
		]))).text();
		expect(output).toBe('data: {"response":"Hello"}\n\ndata: [DONE]\n\n');
	});

	it("propagates streaming errors instead of silently completing", async () => {
		const stream = normalizeChatStream(fromChunks([
			encode('data: {"error":{"message":"inference error"}}\n\n'),
		]));
		await expect(new Response(stream).text()).rejects.toThrow("Workers AI returned a streaming error");
	});
});
