import { describe, expect, it } from "vitest";
import type { ResolvedProvider } from "../src/ai/client";
import { AiRequestError } from "../src/ai/types";
import type { StreamChatOptions, StreamChatResult } from "../src/ai/types";
import { runWorkTask } from "../src/agent/work/runner";

const provider = {
  id: "test",
  label: "Test",
  baseUrl: "http://localhost",
  apiKey: "test",
} as ResolvedProvider;

describe("runWorkTask completion status", () => {
  it("reports complete when an informational retry notice is followed by success", async () => {
    let attempts = 0;
    const stream = async (
      options: StreamChatOptions,
    ): Promise<StreamChatResult> => {
      attempts++;
      if (attempts === 1)
        throw new AiRequestError("temporary network failure", 503);
      options.onDelta?.({ content: "The work is complete." });
      return {
        content: "The work is complete.",
        reasoning: "",
        toolCalls: [],
        finishReason: "stop",
      };
    };

    const outcome = await runWorkTask({
      system: "Complete the task.",
      workId: "work-1",
      messages: [
        {
          id: "task-1",
          role: "user",
          parts: [{ type: "text", text: "Do the work." }],
          ts: 1,
        },
      ],
      tools: [],
      provider,
      model: "test-model",
      contextWindow: 4096,
      stream,
      sleep: async () => {},
    });

    expect(attempts).toBe(2);
    expect(outcome.status).toBe("complete");
    expect(outcome.delivery).toBe("The work is complete.");
    expect(
      outcome.parts.some(
        (part) => part.type === "notice" && part.level === "info",
      ),
    ).toBe(true);
  });
});
