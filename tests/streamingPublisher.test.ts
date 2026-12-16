import { afterEach, describe, expect, it, vi } from "vitest";
import { createStreamingPublisher } from "../src/learn/useAgent/streamingPublisher";

afterEach(() => vi.useRealTimers());

describe("streaming UI publisher", () => {
  it("coalesces a burst into one bounded update", () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    const updates = createStreamingPublisher(publish, 32);

    updates.schedule();
    updates.schedule();
    updates.schedule();
    vi.advanceTimersByTime(31);
    expect(publish).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(publish).toHaveBeenCalledTimes(1);
    updates.dispose();
  });

  it("publishes milestones immediately and cancels a pending duplicate", () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    const updates = createStreamingPublisher(publish, 32);

    updates.schedule();
    updates.schedule(true);
    expect(publish).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(32);
    expect(publish).toHaveBeenCalledTimes(1);
    updates.dispose();
  });

  it("flushes the last text update at turn close and drops timers on dispose", () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    const updates = createStreamingPublisher(publish, 32);

    updates.schedule();
    updates.flush();
    expect(publish).toHaveBeenCalledTimes(1);
    updates.schedule();
    updates.dispose();
    vi.advanceTimersByTime(32);
    expect(publish).toHaveBeenCalledTimes(1);
  });
});
