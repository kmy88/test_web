import type { AgentTool } from "../types.js";

export const datetimeTool: AgentTool = {
    name: "get_datetime",
    label: "Date & Time",
    description: "Get the current date and time in a specified timezone (defaults to local system time).",
    parameters: {
        type: "object",
        properties: {
            timezone: {
                type: "string",
                description: 'IANA timezone name, e.g. "Asia/Seoul", "America/New_York", "UTC". Leave empty for local time.',
            },
            format: {
                type: "string",
                enum: ["iso", "human", "unix"],
                description: '"iso" = ISO 8601, "human" = readable string, "unix" = epoch seconds',
            },
        },
        required: [],
    },
    execute: async (_id, params) => {
        const timezone = params["timezone"] ? String(params["timezone"]) : undefined;
        const format = (params["format"] as string) ?? "human";

        const now = new Date();

        let result: string;
        if (format === "unix") {
            result = String(Math.floor(now.getTime() / 1000));
        } else if (format === "iso") {
            result = timezone
                ? now.toLocaleString("sv-SE", { timeZone: timezone }).replace(" ", "T")
                : now.toISOString();
        } else {
            result = timezone
                ? now.toLocaleString("en-US", { timeZone: timezone, dateStyle: "full", timeStyle: "long" })
                : now.toLocaleString("en-US", { dateStyle: "full", timeStyle: "long" });
        }

        return { content: [{ type: "text", text: result }] };
    },
};
