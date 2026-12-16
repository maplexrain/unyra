import { describe, expect, it } from "vitest";
import type { Conversation } from "../src/agent/types";
import { clearInFlightIfOwned } from "../src/learn/agent/inflight";

describe("empty turn cleanup", () => {
  it("clears only the matching in-flight marker without creating a message", () => {
    const conversation = {
      id: "conversation-1",
      goalId: "goal-1",
      messages: [],
      createdAt: 1,
      updatedAt: 2,
      inflight: { messageId: "turn-1", startedAt: 3 },
    } as Conversation;

    const cleared = clearInFlightIfOwned(conversation, "turn-1");
    expect(cleared.inflight).toBeUndefined();
    expect(cleared.messages).toEqual([]);
    expect(clearInFlightIfOwned(conversation, "different-turn")).toBe(
      conversation,
    );
  });
});
