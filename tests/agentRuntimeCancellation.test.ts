import { describe, expect, it } from "vitest";
import { runAgent } from "../src/agent/runtime";
import type { ResolvedProvider } from "../src/ai/client";
import type { StreamChatOptions, StreamChatResult } from "../src/ai/types";
import type { AgentEvent, AgentTool } from "../src/agent/types";

const provider = {
  id: "test",
  label: "Test",
  baseUrl: "http://localhost",
  apiKey: "test",
} as ResolvedProvider;

describe("agent tool cancellation", () => {
  it("passes the abort signal to a tool and skips later tools in the same response", async () => {
    const controller = new AbortController();
    const invoked: string[] = [];
    const tools: AgentTool[] = [
      {
        name: "first",
        description: "First side effect",
        parameters: { type: "object" },
        run: async (_args, _ctx, signal) => {
          invoked.push("first");
          expect(signal).toBe(controller.signal);
          controller.abort();
          return { ok: true, content: "Stopped after the first tool." };
        },
      },
      {
        name: "second",
        description: "Second side effect",
        parameters: { type: "object" },
        run: async () => {
          invoked.push("second");
          return { ok: true, content: "This must not run." };
        },
      },
    ];
    const stream = async (
      _options: StreamChatOptions,
    ): Promise<StreamChatResult> => ({
      content: "",
      reasoning: "",
      toolCalls: [
        { id: "call-1", name: "first", arguments: "{}" },
        { id: "call-2", name: "second", arguments: "{}" },
      ],
      finishReason: "tool_calls",
    });
    const events: AgentEvent[] = [];

    await runAgent({
      provider,
      model: "test-model",
      system: "Follow the user request.",
      messages: [{ role: "user", content: "Run both tools." }],
      tools,
      ctx: { nodeId: null, goalId: "goal-1" },
      signal: controller.signal,
      stream,
      sleep: async () => {},
      onEvent: (event) => events.push(event),
    });

    expect(invoked).toEqual(["first"]);
    expect(events.filter((event) => event.type === "tool-call")).toHaveLength(
      1,
    );
    expect(events.at(-1)?.type).toBe("done");
  });
});
