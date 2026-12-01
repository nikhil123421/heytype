import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useReducedMotion } from "../../src/hooks/useReducedMotion";
import { getMotion } from "../../src/theme/motion";

function mockMatchMedia(initial: boolean) {
  let listener: ((e: MediaQueryListEvent) => void) | null = null;
  const mql = {
    matches: initial,
    addEventListener: vi.fn((_: string, cb: (e: MediaQueryListEvent) => void) => {
      listener = cb;
    }),
    removeEventListener: vi.fn(),
  };
  window.matchMedia = vi.fn().mockReturnValue(mql) as unknown as typeof window.matchMedia;
  return {
    mql,
    emit: (matches: boolean) => listener?.({ matches } as MediaQueryListEvent),
  };
}

describe("useReducedMotion", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads the initial preference", () => {
    mockMatchMedia(true);
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(true);
  });

  it("updates on change and unsubscribes on unmount", () => {
    const m = mockMatchMedia(false);
    const { result, unmount } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(false);
    act(() => m.emit(true));
    expect(result.current).toBe(true);
    unmount();
    expect(m.mql.removeEventListener).toHaveBeenCalled();
  });
});

describe("motion tokens", () => {
  it("replaces shake with static and flash with fade when reduced", () => {
    expect(getMotion("shake", true).animation).toBe("none");
    expect(getMotion("flash", true).animation).toBe("hex-fade");
    expect(getMotion("flash", false).animation).toBe("hex-flash");
  });
});