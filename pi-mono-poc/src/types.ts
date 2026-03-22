/**
 * Core type definitions mirroring pi-mono's @mariozechner/pi-ai and @mariozechner/pi-agent-core
 *
 * Reference: https://github.com/badlogic/pi-mono
 */

// ─── Content blocks ─────────────────────────────────────────────────────────

export interface TextContent {
    type: "text";
    text: string;
}

export interface ImageContent {
    type: "image";
    mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
    data: string; // base64
}

export interface ToolCall {
    type: "toolCall";
    id: string;
    name: string;
    arguments: Record<string, unknown>;
}

// ─── Messages ────────────────────────────────────────────────────────────────

export interface UserMessage {
    role: "user";
    content: string | (TextContent | ImageContent)[];
    timestamp: number;
}

export interface AssistantMessage {
    role: "assistant";
    content: (TextContent | ToolCall)[];
    model: string;
    usage: Usage;
    stopReason: StopReason;
    errorMessage?: string;
    timestamp: number;
}

export interface ToolResultMessage {
    role: "toolResult";
    toolCallId: string;
    toolName: string;
    content: (TextContent | ImageContent)[];
    isError: boolean;
    timestamp: number;
}

export type Message = UserMessage | AssistantMessage | ToolResultMessage;

// ─── Usage & stop reason ─────────────────────────────────────────────────────

export interface Usage {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
}

export type StopReason = "stop" | "length" | "toolUse" | "error" | "aborted";

// ─── Tool definition ──────────────────────────────────────────────────────────

/** JSON Schema subset for tool parameters */
export interface JsonSchema {
    type: "object";
    properties: Record<string, {
        type: string;
        description?: string;
        enum?: string[];
        items?: { type: string };
    }>;
    required?: string[];
    additionalProperties?: boolean;
}

export interface AgentToolResult {
    content: (TextContent | ImageContent)[];
    isError?: boolean;
}

export type AgentToolUpdateCallback = (partialResult: string) => void;

export interface AgentTool {
    name: string;
    label: string;
    description: string;
    parameters: JsonSchema;
    execute: (
        toolCallId: string,
        params: Record<string, unknown>,
        signal?: AbortSignal,
        onUpdate?: AgentToolUpdateCallback,
    ) => Promise<AgentToolResult>;
}

// ─── Context ──────────────────────────────────────────────────────────────────

export interface Context {
    systemPrompt?: string;
    messages: Message[];
    tools?: AgentTool[];
}

// ─── Stream events (mirrors pi-mono's AssistantMessageEvent) ─────────────────

export type AssistantMessageEvent =
    | { type: "start"; partial: AssistantMessage }
    | { type: "text_delta"; contentIndex: number; delta: string; partial: AssistantMessage }
    | { type: "toolcall_start"; contentIndex: number; partial: AssistantMessage }
    | { type: "toolcall_end"; contentIndex: number; toolCall: ToolCall; partial: AssistantMessage }
    | { type: "done"; reason: StopReason; message: AssistantMessage }
    | { type: "error"; reason: "aborted" | "error"; error: string };

// ─── Agent events (mirrors pi-mono's AgentEvent) ─────────────────────────────

export type AgentEvent =
    | { type: "agent_start" }
    | { type: "agent_end"; messages: Message[] }
    | { type: "turn_start" }
    | { type: "turn_end"; message: AssistantMessage; toolResults: ToolResultMessage[] }
    | { type: "message_start"; message: AssistantMessage }
    | { type: "message_update"; message: AssistantMessage; event: AssistantMessageEvent }
    | { type: "message_end"; message: AssistantMessage }
    | { type: "tool_execution_start"; toolCallId: string; toolName: string; args: Record<string, unknown> }
    | { type: "tool_execution_update"; toolCallId: string; toolName: string; partial: string }
    | { type: "tool_execution_end"; toolCallId: string; toolName: string; result: string; isError: boolean };

// ─── Agent loop config ────────────────────────────────────────────────────────

export interface AgentLoopConfig {
    model: string;
    apiKey: string;
    baseURL?: string;
    systemPrompt?: string;
    tools?: AgentTool[];
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
    /** "sequential" (default) or "parallel" tool execution */
    toolExecution?: "sequential" | "parallel";
    onEvent?: (event: AgentEvent) => void;
}
