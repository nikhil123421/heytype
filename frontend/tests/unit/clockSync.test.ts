import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ClockSyncSession,
  chooseOffset,
  measureOffset,
  rttMs,
  sampleOffsetMs,
  serverNowMs,
  toClientMs,
  type ClockSample,
} from "../../src/realtime/clockSync";

// Sample with a given rtt and true offset (server = client + offset at midpoint).
function sample(send: number, rtt: number, offset: number): ClockSample {
  return { clientSendMs: send, clientReceiveMs: send + rtt, serverTimeMs: send + rtt / 2 + offset };
}

afterEach(() => vi.useRealTimers());

describe("sample math", () => {
  it("computes rtt and offset", () => {
    const s: ClockSample = { clientSendMs: 1000, serverTimeMs: 5060, clientReceiveMs: 1080 };
    expect(rttMs(s)).toBe(80);
    expect(sampleOffsetMs(s)).toBe(5060 - 1040);
  });
});

describe("chooseOffset", () => {
  it("returns null for fewer than 5 samples", () => {
    expect(chooseOffset([])).toBeNull();
    expect(chooseOffset([1, 2, 3, 4].map((i) => sample(i, 10 * i, i)))).toBeNull();
  });

  it("picks the median-RTT sample's offset, ignoring a high-RTT outlier", () => {
    const samples = [
      sample(0, 40, 100),
      sample(0, 20, 200),
      sample(0, 900, 999), // outlier
      sample(0, 30, 300), // median rtt
      sample(0, 10, 400),
    ];
    expect(chooseOffset(samples)).toBe(300);
  });

  it("uses the lower median for even counts", () => {
    const samples = [
      sample(0, 10, 1),
      sample(0, 20, 2),
      sample(0, 30, 3), // lower median of 6
      sample(0, 40, 4),
      sample(0, 50, 5),
      sample(0, 60, 6),
    ];
    expect(chooseOffset(samples)).toBe(3);
    expect(chooseOffset([...samples].reverse())).toBe(3);
  });
});

describe("conversions", () => {
  it("round trips server and client time", () => {
    expect(serverNowMs(1000, 250)).toBe(1250);
    expect(toClientMs(1250, 250)).toBe(1000);
    expect(toClientMs(serverNowMs(123456, -77), -77)).toBe(123456);
  });
});

describe("measureOffset", () => {
  it("collects exactly 5 samples by default and returns the median offset", async () => {
    let clock = 0;
    const rtts = [50, 10, 30, 20, 40];
    let i = 0;
    const ping = vi.fn(async () => {
      const rtt = rtts[i++];
      clock += rtt; // advance client clock during the ping
      return clock - rtt / 2 + 500 * 1; // server ahead by 500
    });
    const offset = await measureOffset({ ping, now: () => clock });
    expect(ping).toHaveBeenCalledTimes(5);
    expect(offset).toBe(500);
  });
});

describe("ClockSyncSession", () => {
  function makeSession() {
    vi.useFakeTimers();
    let clock = 0;
    const ping = vi.fn(async () => {
      clock += 10;
      return clock - 5 + 100;
    });
    const onOffset = vi.fn();
    const session = new ClockSyncSession({ ping, now: () => clock, onOffset });
    return { session, ping, onOffset };
  }

  it("measures on start and every 30 s, then stops", async () => {
    const { session, ping, onOffset } = makeSession();
    session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ping).toHaveBeenCalledTimes(5);
    expect(onOffset).toHaveBeenCalledTimes(1);
    expect(onOffset).toHaveBeenLastCalledWith(100);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(onOffset).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(onOffset).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(onOffset).toHaveBeenCalledTimes(3);
    expect(ping).toHaveBeenCalledTimes(15);

    session.stop();
    expect(session.isRunning).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(onOffset).toHaveBeenCalledTimes(3);
  });

  it("reports ping errors and keeps running", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const onOffset = vi.fn();
    const session = new ClockSyncSession({
      ping: async () => {
        throw new Error("down");
      },
      now: () => 0,
      onOffset,
      onError,
    });
    session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onOffset).not.toHaveBeenCalled();
    expect(session.isRunning).toBe(true);
    session.stop();
  });
});
