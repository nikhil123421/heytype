import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useClockOffset } from "../../src/hooks/useClockOffset";

afterEach(() => vi.useRealTimers());

function setup(enabled = true) {
  let clock = 0;
  const ping = vi.fn(async () => {
    clock += 10;
    return clock - 5 + 250;
  });
  const onOffset = vi.fn();
  const hook = renderHook(
    ({ enabled }) => useClockOffset({ ping, now: () => clock, onOffset, enabled }),
    { initialProps: { enabled } },
  );
  return { hook, ping, onOffset };
}

describe("useClockOffset", () => {
  it("is null until the first measurement, then exposes the offset and calls back", async () => {
    vi.useFakeTimers();
    const { hook, onOffset } = setup();
    expect(hook.result.current).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current).toBe(250);
    expect(onOffset).toHaveBeenCalledWith(250);
  });

  it("does not measure when disabled and stops on unmount", async () => {
    vi.useFakeTimers();
    const off = setup(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(off.ping).not.toHaveBeenCalled();
    expect(off.hook.result.current).toBeNull();

    const on = setup();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const calls = on.ping.mock.calls.length;
    on.hook.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    expect(on.ping.mock.calls.length).toBe(calls);
  });
});
