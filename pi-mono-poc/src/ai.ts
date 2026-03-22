/**
 * OpenAI streaming provider — mirrors pi-mono's packages/ai/src/providers/openai-completions.ts
 *
 * Converts internal Message format → OpenAI chat format, streams responses,
 * and emits AssistantMessageEvent objects for downstream consumers.
 */

import OpenAI from "openai";
import type {
    AgentTool,
    AssistantMessage,
    AssistantMessageEvent,
    Context,
    Message,
    TextContent,
    ToolCall,
    Usage,
} from "./types.js";

// ─── Message conversion ───────────────────────────────────────────────────────

function convertMessages(messages: Message[]): OpenAI.Chat.ChatCompletionMessageParam[] {
    const out: OpenAI.Chat.ChatCompletionMessageParam[] = [];

    for (const msg of messages) {
        if (msg.role === "user") {
            if (typeof msg.content === "string") {
                out.push({ role: "user", content: msg.content });
            } else {
                out.push({
                    role: "user",
                    content: msg.content.map((c) => {
                        if (c.type === "text") {
                            return { type: "text" as const, text: c.text };
                        }
                        return {
                            type: "image_url" as const,
                            image_url: {
                                url: `data:${c.mediaType};base64,${c.data}`,
                            },
                        };
                    }),
                });
            }
        } else if (msg.role === "assistant") {
            const toolCalls = msg.content
                .filter((c): c is ToolCall => c.type === "toolCall")
                .map((c) => ({
                    id: c.id,
                    type: "function" as const,
                    function: {
                        name: c.name,
                        arguments: JSON.stringify(c.arguments),
                    },
                }));

            const textParts = msg.content
                .filter((c): c is TextContent => c.type === "text")
                .map((c) => c.text)
                .join("");

            out.push({
                role: "assistant",
                content: textParts || null,
                tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
            });
        } else if (msg.role === "toolResult") {
            // OpenAI expects one tool message per tool call result
            const text = msg.content
                .filter((c): c is TextContent => c.type === "text")
                .map((c) => c.text)
                .join("\n");

            out.push({
                role: "tool",
                tool_call_id: msg.toolCallId,
                content: text,
            });
        }
    }

    return out;
}

function convertTools(tools: AgentTool[]): OpenAI.Chat.ChatCompletionTool[] {
    return tools.map((t) => ({
        type: "function" as const,
        function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters as Record<string, unknown>,
        },
    }));
}

function makeEmptyAssistantMessage(model: string): AssistantMessage {
    return {
        role: "assistant",
        content: [],
        model,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        stopReason: "stop",
        timestamp: Date.now(),
    };
}

// ─── Streaming completion ─────────────────────────────────────────────────────

export interface StreamOptions {
    apiKey: string;
    baseURL?: string;
    model: string;
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
}

/**
 * Streams a chat completion from OpenAI and yields AssistantMessageEvent objects.
 * Mirrors pi-mono's streamOpenAICompletions().
 */
export async function* streamCompletion(
    context: Context,
    options: StreamOptions,
): AsyncGenerator<AssistantMessageEvent> {
    const client = new OpenAI({
        apiKey: options.apiKey,
        baseURL: options.baseURL,
    });

    const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [];

    if (context.systemPrompt) {
        messages.push({ role: "system", content: context.systemPrompt });
    }
    messages.push(...convertMessages(context.messages));

    const tools = context.tools && context.tools.length > 0
        ? convertTools(context.tools)
        : undefined;

    const partial = makeEmptyAssistantMessage(options.model);
    yield { type: "start", partial: { ...partial } };

    // Track in-progress tool calls by index
    const pendingToolCalls: Map<number, { id: string; name: string; argsRaw: string }> = new Map();

    const stream = client.beta.chat.completions.stream({
        model: options.model,
        messages,
        tools,
        tool_choice: tools ? "auto" : undefined,
        temperature: options.temperature,
        max_tokens: options.maxTokens,
        stream_options: { include_usage: true },
    });

    let contentIndex = 0;
    let activeTextIndex: number | null = null;

    for await (const chunk of stream) {
        if (options.signal?.aborted) {
            yield { type: "error", reason: "aborted", error: "Aborted by user" };
            stream.abort();
            return;
        }

        const choice = chunk.choices?.[0];
        if (!choice) {
            // Usage-only chunk
            if (chunk.usage) {
                const u: Usage = {
                    inputTokens: chunk.usage.prompt_tokens,
                    outputTokens: chunk.usage.completion_tokens,
                    totalTokens: chunk.usage.total_tokens,
                };
                partial.usage = u;
            }
            continue;
        }

        const delta = choice.delta;

        // ── Text content ──────────────────────────────────────────────────
        if (delta.content) {
            if (activeTextIndex === null) {
                activeTextIndex = contentIndex++;
                partial.content.push({ type: "text", text: "" });
            }
            const block = partial.content[activeTextIndex] as TextContent;
            block.text += delta.content;

            yield {
                type: "text_delta",
                contentIndex: activeTextIndex,
                delta: delta.content,
                partial: { ...partial, content: [...partial.content] },
            };
        }

        // ── Tool calls ────────────────────────────────────────────────────
        if (delta.tool_calls) {
            // Close any open text block
            activeTextIndex = null;

            for (const tcDelta of delta.tool_calls) {
                const idx = tcDelta.index;

                if (!pendingToolCalls.has(idx)) {
                    // New tool call starting
                    const newIdx = contentIndex++;
                    pendingToolCalls.set(idx, {
                        id: tcDelta.id ?? "",
                        name: tcDelta.function?.name ?? "",
                        argsRaw: tcDelta.function?.arguments ?? "",
                    });

                    const placeholder: ToolCall = {
                        type: "toolCall",
                        id: tcDelta.id ?? "",
                        name: tcDelta.function?.name ?? "",
                        arguments: {},
                    };
                    partial.content.push(placeholder);
                    pendingToolCalls.set(idx, {
                        ...pendingToolCalls.get(idx)!,
                    });

                    yield {
                        type: "toolcall_start",
                        contentIndex: newIdx,
                        partial: { ...partial, content: [...partial.content] },
                    };
                } else {
                    // Accumulate streaming arguments
                    const pending = pendingToolCalls.get(idx)!;
                    if (tcDelta.function?.arguments) {
                        pending.argsRaw += tcDelta.function.arguments;
                    }
                    if (tcDelta.id) pending.id = tcDelta.id;
                    if (tcDelta.function?.name) pending.name = tcDelta.function.name;
                }
            }
        }

        // ── Finish reason ─────────────────────────────────────────────────
        if (choice.finish_reason) {
            // Finalise all pending tool calls
            let tcContentIdx = partial.content.findIndex((c) => c.type === "toolCall");
            for (const [streamIdx, pending] of pendingToolCalls) {
                let args: Record<string, unknown> = {};
                try {
                    args = JSON.parse(pending.argsRaw);
                } catch {
                    // Partial JSON — keep empty
                }

                const toolCall: ToolCall = {
                    type: "toolCall",
                    id: pending.id,
                    name: pending.name,
                    arguments: args,
                };

                // Update placeholder in content
                const placeholderIdx = partial.content.findIndex(
                    (c, i) => c.type === "toolCall" && i >= tcContentIdx,
                );
                if (placeholderIdx !== -1) {
                    partial.content[placeholderIdx] = toolCall;
                    yield {
                        type: "toolcall_end",
                        contentIndex: placeholderIdx,
                        toolCall,
                        partial: { ...partial, content: [...partial.content] },
                    };
                    tcContentIdx = placeholderIdx + 1;
                }
            }

            const stopReason =
                choice.finish_reason === "tool_calls" ? "toolUse"
                : choice.finish_reason === "length" ? "length"
                : "stop";

            partial.stopReason = stopReason;
            partial.timestamp = Date.now();

            yield { type: "done", reason: stopReason, message: { ...partial, content: [...partial.content] } };
        }
    }
}
