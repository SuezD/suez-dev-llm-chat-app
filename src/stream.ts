/**
 * Keep /api/chat's existing SSE contract ({ response: string }) when a
 * Workers AI model emits OpenAI-compatible chat completion chunks instead.
 */
export function normalizeChatStream(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
	const decoder = new TextDecoder();
	const encoder = new TextEncoder();
	let buffer = "";
	let sawDone = false;

	function emitEvent(event: string, controller: TransformStreamDefaultController<Uint8Array>) {
		if (sawDone) return;
		const data = event.split(/\r?\n/)
			.filter(line => line.startsWith("data:"))
			.map(line => line.slice(5).replace(/^ /, ""))
			.join("\n");
		if (!data) return;

		if (data.trim() === "[DONE]") {
			sawDone = true;
			controller.enqueue(encoder.encode("data: [DONE]\n\n"));
			return;
		}

		const chunk = JSON.parse(data) as {
			response?: string;
			choices?: Array<{ delta?: { content?: string | null } }>;
			error?: unknown;
		};
		if (chunk.error) throw new Error("Workers AI returned a streaming error");

		const text = chunk.response ?? chunk.choices?.[0]?.delta?.content;
		if (typeof text === "string" && text.length > 0) {
			controller.enqueue(encoder.encode(`data: ${JSON.stringify({ response: text })}\n\n`));
		}
	}

	function drain(controller: TransformStreamDefaultController<Uint8Array>) {
		let boundary: RegExpExecArray | null;
		while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
			emitEvent(buffer.slice(0, boundary.index), controller);
			buffer = buffer.slice(boundary.index + boundary[0].length);
		}
	}

	return stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
		transform(chunk, controller) {
			buffer += decoder.decode(chunk, { stream: true });
			drain(controller);
		},
		flush(controller) {
			buffer += decoder.decode();
			drain(controller);
			if (buffer.trim()) emitEvent(buffer, controller);
		},
	}));
}
