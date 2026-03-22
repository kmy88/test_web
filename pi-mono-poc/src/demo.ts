/**
 * pi-mono POC Demo
 * ─────────────────
 * Windows 11 compatible Node.js agent using OpenAI API.
 *
 * Setup:
 *   1. npm install
 *   2. set OPENAI_API_KEY=sk-...    (Windows CMD)
 *      $env:OPENAI_API_KEY="sk-..." (Windows PowerShell)
 *   3. npx tsx src/demo.ts
 *
 * Or with .env file:
 *   Copy .env.example → .env, fill in your key, then run.
 */

import { readFileSync, existsSync } from "fs";
import path from "path";
import readline from "readline/promises";
import { run, agentLoop } from "./agent.js";
import { calculatorTool } from "./tools/calculator.js";
import { datetimeTool } from "./tools/datetime.js";
import { readFileTool, listFilesTool } from "./tools/filesystem.js";
import type { AgentLoopConfig } from "./types.js";

// ─── Load .env if present (no external dotenv dependency) ────────────────────

function loadDotEnv(): void {
    const envPath = path.resolve(process.cwd(), ".env");
    if (!existsSync(envPath)) return;
    const lines = readFileSync(envPath, "utf-8").split("\n");
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
        if (!process.env[key]) process.env[key] = val;
    }
}

loadDotEnv();

// ─── Config ──────────────────────────────────────────────────────────────────

const OPENAI_API_KEY = process.env["OPENAI_API_KEY"];
if (!OPENAI_API_KEY) {
    console.error("ERROR: OPENAI_API_KEY environment variable is not set.");
    console.error("  Windows CMD:        set OPENAI_API_KEY=sk-...");
    console.error("  Windows PowerShell: $env:OPENAI_API_KEY=\"sk-...\"");
    process.exit(1);
}

const MODEL = process.env["OPENAI_MODEL"] ?? "gpt-4o-mini";

const BASE_CONFIG: Omit<AgentLoopConfig, "systemPrompt"> = {
    apiKey: OPENAI_API_KEY,
    model: MODEL,
    tools: [calculatorTool, datetimeTool, readFileTool, listFilesTool],
    toolExecution: "sequential",
};

// ─── Demo modes ───────────────────────────────────────────────────────────────

async function runSingleShot(): Promise<void> {
    console.log("═══════════════════════════════════════════════════");
    console.log(" pi-mono POC — Single-shot demo");
    console.log(`  Model : ${MODEL}`);
    console.log(`  Tools : ${BASE_CONFIG.tools!.map((t) => t.name).join(", ")}`);
    console.log("═══════════════════════════════════════════════════\n");

    const config: AgentLoopConfig = {
        ...BASE_CONFIG,
        systemPrompt: "You are a helpful assistant with access to tools. Use them when needed.",
    };

    const query =
        'What is (123 * 456) + 789? Also, what is the current time in Seoul (Asia/Seoul)? Finally, list the files in the current directory.';

    console.log(`User: ${query}\n`);
    console.log("Assistant: ");

    await run(query, config);
    console.log("\n");
}

async function runInteractiveChat(): Promise<void> {
    console.log("═══════════════════════════════════════════════════");
    console.log(" pi-mono POC — Interactive Chat");
    console.log(`  Model : ${MODEL}`);
    console.log(`  Tools : ${BASE_CONFIG.tools!.map((t) => t.name).join(", ")}`);
    console.log("  Type 'exit' or Ctrl+C to quit.");
    console.log("═══════════════════════════════════════════════════\n");

    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    });

    const config: AgentLoopConfig = {
        ...BASE_CONFIG,
        systemPrompt:
            "You are a helpful assistant running on Windows 11. " +
            "You have tools to do math, check the date/time, and read files. " +
            "Use them proactively when the user's question requires it.",
    };

    while (true) {
        let input: string;
        try {
            input = (await rl.question("You: ")).trim();
        } catch {
            break;
        }

        if (!input || input.toLowerCase() === "exit" || input.toLowerCase() === "quit") {
            console.log("Goodbye!");
            rl.close();
            break;
        }

        process.stdout.write("\nAssistant: ");

        for await (const event of agentLoop(input, config)) {
            if (event.type === "message_update" && event.event.type === "text_delta") {
                process.stdout.write(event.event.delta);
            }
            if (event.type === "tool_execution_start") {
                process.stdout.write(
                    `\n  ⚙  [${event.toolName}] ${JSON.stringify(event.args)}\n  → `,
                );
            }
            if (event.type === "tool_execution_end") {
                const preview = event.result.replace(/\n/g, " ").slice(0, 120);
                process.stdout.write(`${preview}${event.result.length > 120 ? "…" : ""}\n`);
            }
        }

        console.log("\n");
    }
}

// ─── Entry point ──────────────────────────────────────────────────────────────

const mode = process.argv[2] ?? "demo";

if (mode === "chat") {
    await runInteractiveChat();
} else {
    await runSingleShot();
}
