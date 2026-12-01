import { useEffect, useRef, useState } from "react";
import { ClockSyncSession, type ClockSyncSessionOptions } from "../realtime/clockSync";

export interface UseClockOffsetOptions extends Omit<ClockSyncSessionOptions, "onOffset"> {
  /** Set false to pause syncing (e.g. while the socket is disconnected). */
  enabled?: boolean;
  /** Optional callback, e.g. a store setter. */
  onOffset?: (offsetMs: number) => void;
}

/**
 * Runs a ClockSyncSession while enabled (measures on start, then every 30 s)
 * and returns the latest offset in ms, or null before the first measurement.
 * Dependencies are read through a ref so a new `ping` closure does not restart
 * the session; toggle `enabled` (e.g. on reconnect) to restart it.
 */
export function useClockOffset(options: UseClockOffsetOptions): number | null {
  const [offset, setOffset] = useState<number | null>(null);
  const ref = useRef(options);
  ref.current = options;
  const enabled = options.enabled ?? true;

  useEffect(() => {
    if (!enabled) return;
    const o = ref.current;
    const session = new ClockSyncSession({
      ping: () => ref.current.ping(),
      now: () => ref.current.now(),
      sampleCount: o.sampleCount,
      intervalMs: o.intervalMs,
      timers: o.timers,
      onError: (e) => ref.current.onError?.(e),
      onOffset: (v) => {
        setOffset(v);
        ref.current.onOffset?.(v);
      },
    });
    session.start();
    return () => session.stop();
  }, [enabled]);

  return offset;
}
