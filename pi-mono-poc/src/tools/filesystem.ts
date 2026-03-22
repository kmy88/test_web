/**
 * Safe read-only filesystem tools for the POC.
 * Restricted to files within the current working directory.
 */

import fs from "fs/promises";
import path from "path";
import type { AgentTool } from "../types.js";

const ROOT = process.cwd();

function safePath(filePath: string): string {
    const resolved = path.resolve(ROOT, filePath);
    if (!resolved.startsWith(ROOT + path.sep) && resolved !== ROOT) {
        throw new Error(`Access denied: "${filePath}" is outside the working directory.`);
    }
    return resolved;
}

export const readFileTool: AgentTool = {
    name: "read_file",
    label: "Read File",
    description: "Read the text contents of a file (relative to the current working directory).",
    parameters: {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "Relative file path, e.g. src/demo.ts",
            },
        },
        required: ["path"],
    },
    execute: async (_id, params) => {
        const filePath = String(params["path"] ?? "");
        try {
            const abs = safePath(filePath);
            const content = await fs.readFile(abs, "utf-8");
            const lines = content.split("\n").length;
            return {
                content: [{
                    type: "text",
                    text: `File: ${filePath} (${lines} lines)\n\`\`\`\n${content}\n\`\`\``,
                }],
            };
        } catch (err) {
            return {
                content: [{ type: "text", text: `Error reading "${filePath}": ${err}` }],
                isError: true,
            };
        }
    },
};

export const listFilesTool: AgentTool = {
    name: "list_files",
    label: "List Files",
    description: "List files in a directory (relative to the current working directory). Not recursive.",
    parameters: {
        type: "object",
        properties: {
            directory: {
                type: "string",
                description: 'Directory path, e.g. "src" or "." for root',
            },
        },
        required: ["directory"],
    },
    execute: async (_id, params) => {
        const dir = String(params["directory"] ?? ".");
        try {
            const abs = safePath(dir);
            const entries = await fs.readdir(abs, { withFileTypes: true });
            const lines = entries.map((e) => `${e.isDirectory() ? "[DIR]  " : "[FILE] "}${e.name}`);
            return {
                content: [{
                    type: "text",
                    text: `Contents of ${dir}:\n${lines.join("\n")}`,
                }],
            };
        } catch (err) {
            return {
                content: [{ type: "text", text: `Error listing "${dir}": ${err}` }],
                isError: true,
            };
        }
    },
};
