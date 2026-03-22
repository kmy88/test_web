/**
 * Agent loop — mirrors pi-mono's packages/agent/src/agent-loop.ts + agent.ts
 *
 * Implements the agentic loop:
 *   1. Stream assistant response
 *   2. If stop reason is "toolUse" → execute tools → append results → repeat
 *   3. If stop reason is "stop" / "length" → end
 */

import { streamCompletion } from "./ai.js";
import type {
    AgentEvent,
    AgentLoopConfig,
    AgentTool,
    AssistantMessage,
    Context,
    Message,
    ToolCall,
    ToolResultMessage,
} from "./types.js";

// ─── Tool execution ───────────────────────────────────────────────────────────

async function executeToolSequential(
    toolCalls: ToolCall[],
    tools: AgentTool[],
    signal: AbortSignal | undefined,
    emit: (e: AgentEvent) => void,
): Promise<ToolResultMessage[]> {
    const results: ToolResultMessage[] = [];

    for (const tc of toolCalls) {
        const tool = tools.find((t) => t.name === tc.name);

        if (!tool) {
            results.push({
                role: "toolResult",
                toolCallId: tc.id,
                toolName: tc.name,
                content: [{ type: "text", text: `Tool "${tc.name}" not found.` }],
                isError: true,
                timestamp: Date.now(),
            });
            continue;
        }

        emit({ type: "tool_execution_start", toolCallId: tc.id, toolName: tc.name, args: tc.arguments });

        const onUpdate = (partial: string) => {
            emit({ type: "tool_execution_update", toolCallId: tc.id, toolName: tc.name, partial });
        };

        let toolResult: ToolResultMessage;
        try {
            const result = await tool.execute(tc.id, tc.arguments, signal, onUpdate);
            const text = result.content
                .filter((c) => c.type === "text")
                .map((c) => ("text" in c ? c.text : ""))
                .join("\n");

            emit({ type: "tool_execution_end", toolCallId: tc.id, toolName: tc.name, result: text, isError: false });

            toolResult = {
                role: "toolResult",
                toolCallId: tc.id,
                toolName: tc.name,
                content: result.content,
                isError: result.isError ?? false,
                timestamp: Date.now(),
            };
        } catch (err: unknown) {
            const errorText = err instanceof Error ? err.message : String(err);
            emit({ type: "tool_execution_end", toolCallId: tc.id, toolName: tc.name, result: errorText, isError: true });

            toolResult = {
                role: "toolResult",
                toolCallId: tc.id,
                toolName: tc.name,
                content: [{ type: "text", text: `Error: ${errorText}` }],
                isError: true,
                timestamp: Date.now(),
            };
        }

        results.push(toolResult);
    }

    return results;
}

async function executeToolParallel(
    toolCalls: ToolCall[],
    tools: AgentTool[],
    signal: AbortSignal | undefined,
    emit: (e: AgentEvent) => void,
): Promise<ToolResultMessage[]> {
    return Promise.all(
        toolCalls.map((tc) =>
            executeToolSequential([tc], tools, signal, emit).then((r) => r[0]),
        ),
    );
}

// ─── Agent loop ───────────────────────────────────────────────────────────────

/**
 * Runs the full agentic loop: stream → tools → stream → ... → final answer.
 *
 * Yields AgentEvent objects for every lifecycle step so consumers can render
 * real-time UI / logs.
 */
export async function* agentLoop(
    userInput: string,
    config: AgentLoopConfig,
): AsyncGenerator<AgentEvent> {
    const history: Message[] = [
        {
            role: "user",
            content: userInput,
            timestamp: Date.now(),
        },
    ];

    const emit = (e: AgentEvent) => {
        config.onEvent?.(e);
    };

    yield { type: "agent_start" };
    emit({ type: "agent_start" });

    while (true) {
        // Build context for this turn
        const context: Context = {
            systemPrompt: config.systemPrompt,
            messages: history,
            tools: config.tools,
        };

        yield { type: "turn_start" };
        emit({ type: "turn_start" });

        // ── Stream assistant response ──────────────────────────────────────
        let finalMessage: AssistantMessage | null = null;

        for await (const event of streamCompletion(context, {
            apiKey: config.apiKey,
            baseURL: config.baseURL,
            model: config.model,
            temperature: config.temperature,
            maxTokens: config.maxTokens,
            signal: config.signal,
        })) {
            if (event.type === "start") {
                yield { type: "message_start", message: event.partial };
                emit({ type: "message_start", message: event.partial });
            } else if (event.type === "text_delta" || event.type === "toolcall_start" || event.type === "toolcall_end") {
                yield { type: "message_update", message: event.partial, event };
                emit({ type: "message_update", message: event.partial, event });
            } else if (event.type === "done") {
                finalMessage = event.message;
                yield { type: "message_end", message: finalMessage };
                emit({ type: "message_end", message: finalMessage });
            } else if (event.type === "error") {
                const errorMsg: AssistantMessage = {
                    role: "assistant",
                    content: [{ type: "text", text: `Stream error: ${event.error}` }],
                    model: config.model,
                    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
                    stopReason: "error",
                    errorMessage: event.error,
                    timestamp: Date.now(),
                };
                history.push(errorMsg);
                yield { type: "agent_end", messages: history };
                emit({ type: "agent_end", messages: history });
                return;
            }
        }

        if (!finalMessage) break;
        history.push(finalMessage);

        // ── If no tool calls, we're done ──────────────────────────────────
        if (finalMessage.stopReason !== "toolUse") {
            yield { type: "turn_end", message: finalMessage, toolResults: [] };
            emit({ type: "turn_end", message: finalMessage, toolResults: [] });
            break;
        }

        // ── Execute tool calls ─────────────────────────────────────────────
        const toolCalls = finalMessage.content.filter((c): c is import("./types.js").ToolCall => c.type === "toolCall");
        const tools = config.tools ?? [];
        const executor = config.toolExecution === "parallel" ? executeToolParallel : executeToolSequential;

        const toolResults = await executor(toolCalls, tools, config.signal, (e) => {
            void (async () => { /* emit without yield — handled via onEvent */ })();
            emit(e);
        });

        // Yield tool events directly so the generator consumer sees them
        for (const tc of toolCalls) {
            yield { type: "tool_execution_start", toolCallId: tc.id, toolName: tc.name, args: tc.arguments };
        }
        for (const tr of toolResults) {
            const text = tr.content
                .filter((c) => c.type === "text")
                .map((c) => ("text" in c ? c.text : ""))
                .join("\n");
            yield { type: "tool_execution_end", toolCallId: tr.toolCallId, toolName: tr.toolName, result: text, isError: tr.isError };
        }

        // Append tool results to history and continue the loop
        history.push(...toolResults);

        yield { type: "turn_end", message: finalMessage, toolResults };
        emit({ type: "turn_end", message: finalMessage, toolResults });
    }

    yield { type: "agent_end", messages: history };
    emit({ type: "agent_end", messages: history });
}

// ─── Convenience: run to completion and return final text ─────────────────────

/**
 * Simplified wrapper — runs the agent loop and returns the final assistant text.
 * Writes streaming output to stdout as it arrives.
 */
export async function run(
    userInput: string,
    config: AgentLoopConfig,
): Promise<string> {
    let finalText = "";

    for await (const event of agentLoop(userInput, config)) {
        if (event.type === "message_update" && event.event.type === "text_delta") {
            process.stdout.write(event.event.delta);
        }
        if (event.type === "tool_execution_start") {
            process.stdout.write(`\n[Tool: ${event.toolName}] args: ${JSON.stringify(event.args)}\n`);
        }
        if (event.type === "tool_execution_end") {
            process.stdout.write(`[Tool: ${event.toolName}] → ${event.isError ? "ERROR: " : ""}${event.result.slice(0, 200)}\n`);
        }
        if (event.type === "agent_end") {
            const lastMsg = event.messages.at(-1);
            if (lastMsg?.role === "assistant") {
                finalText = lastMsg.content
                    .filter((c) => c.type === "text")
                    .map((c) => ("text" in c ? c.text : ""))
                    .join("");
            }
        }
    }

    return finalText;
}
