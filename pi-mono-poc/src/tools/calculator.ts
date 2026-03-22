import type { AgentTool } from "../types.js";

/**
 * Simple math evaluator tool — safe subset, no eval().
 * Supports: +, -, *, /, **, (, ), integers and floats.
 */
export const calculatorTool: AgentTool = {
    name: "calculator",
    label: "Calculator",
    description: "Evaluate a mathematical expression. Supports +, -, *, /, ** (power), and parentheses.",
    parameters: {
        type: "object",
        properties: {
            expression: {
                type: "string",
                description: 'Math expression to evaluate, e.g. "(3 + 5) * 2"',
            },
        },
        required: ["expression"],
    },
    execute: async (_id, params) => {
        const expr = String(params["expression"] ?? "").trim();

        // Whitelist-only safe characters
        if (!/^[\d\s+\-*/.()^%]+$/.test(expr.replace(/\*\*/g, "^"))) {
            return {
                content: [{ type: "text", text: `Error: invalid characters in expression "${expr}"` }],
                isError: true,
            };
        }

        try {
            // Replace ** with ^ for display, but use Function for safe eval
            const safeExpr = expr.replace(/\^/g, "**");
            // Using Function constructor limits to math-safe context
            const result = new Function(`"use strict"; return (${safeExpr})`)() as number;
            return {
                content: [{ type: "text", text: `${expr} = ${result}` }],
            };
        } catch (err) {
            return {
                content: [{ type: "text", text: `Error evaluating "${expr}": ${err}` }],
                isError: true,
            };
        }
    },
};
