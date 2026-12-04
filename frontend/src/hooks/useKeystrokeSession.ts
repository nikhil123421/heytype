/**
 * Orchestrates keystroke sending for the arena: SequenceTracker (ids, sequence
 * numbers, retransmit, resync trigger) + reconciliation (displayed buffer =
 * confirmed + pending prediction) + the socket client and the store.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSocketClient } from '../realtime/socket';
import {
  addPending,
  applyResync,
  predictBuffer,
  reconcileAck,
  reconcileRejection,
  type ReconcileState,
} from '../realtime/reconciliation';
import { applyShiftedPositions } from '../realtime/shiftedPassage';
import { SequenceTracker, type KeystrokeToSend } from '../realtime/sequenceTracker';
import { useAppStore } from '../state/store';
import { isKeystrokeAck, type KeystrokeResponse, type TypedBuffer } from '../types/domain';

const RESYNC_RETRY_MS = 1100;
const RESYNC_MAX_ATTEMPTS = 3;
const EMPTY: ReconcileState = { confirmed: [], pending: [] };

export interface KeystrokeSession {
  /** Typed buffer to render: authoritative buffer plus pending prediction. */
  displayed: TypedBuffer;
  passage: string;
  /** False during COUNTDOWN, after Finish/DNF, or while disconnected. */
  enabled: boolean;
  /** One physical key press: a printable char or "BACKSPACE". */
  press: (key: string) => void;
}

export function useKeystrokeSession(): KeystrokeSession {
  const matchId = useAppStore((s) => s.match.matchId);
  const racing = useAppStore((s) => s.match.matchState === 'RACING');
  const rawPassage = useAppStore((s) => s.match.passageText) ?? '';
  const shifted = useAppStore((s) => s.match.shiftedPositions);
  const shiftActive = useAppStore((s) =>
    s.match.effects.some((e) => e.power === 'SUDDEN_SHIFT' && e.target_id === s.session.playerId),
  );
  // Expected text: uppercase at the Shifted_Positions, so local comparison matches the server (Req 45.17).
  const passage = useMemo(() => applyShiftedPositions(rawPassage, shifted), [rawPassage, shifted]);
  const connected = useAppStore((s) => s.connection.status === 'connected');
  const myId = useAppStore((s) => s.session.playerId);
  const myStatus = useAppStore((s) => (myId ? s.match.players[myId]?.status : undefined)) ?? 'ACTIVE';

  const passageRef = useRef(passage);
  passageRef.current = passage;
  const rsRef = useRef<ReconcileState>(EMPTY);
  const [rs, setRs] = useState<ReconcileState>(EMPTY);
  const mounted = useRef(true);
  const connCounter = useRef(0);
  const trackerRef = useRef<SequenceTracker | null>(null);
  const fnRef = useRef<{ send: (k: KeystrokeToSend) => void; resync: () => void }>({
    send: () => {},
    resync: () => {},
  });

  if (trackerRef.current === null) {
    trackerRef.current = new SequenceTracker({
      send: (k) => fnRef.current.send(k),
      requestResync: () => fnRef.current.resync(),
      connectionId: 'c0',
    });
  }
  const tracker = trackerRef.current;

  const commit = useCallback(
    (next: ReconcileState) => {
      // Drop pending entries the tracker already discarded.
      const live = new Set(tracker.pending().map((p) => p.event_id));
      const state: ReconcileState = {
        confirmed: next.confirmed,
        crcs: next.crcs,
        pending: next.pending.filter((p) => live.has(p.eventId)),
      };
      rsRef.current = state;
      if (mounted.current) setRs(state);
    },
    [tracker],
  );

  const doResync = useCallback(
    async (attempt = 1): Promise<void> => {
      const id = useAppStore.getState().match.matchId;
      if (!id) return;
      let ok = false;
      try {
        const res = await getSocketClient().resync(id);
        if (res.ok) {
          ok = true;
          tracker.onResync(res.last_consumed_sequence);
          commit(applyResync(rsRef.current, passageRef.current, res.typed_buffer));
          useAppStore.getState().applyResync(res);
        }
      } catch {
        /* retried below */
      }
      if (!ok && attempt < RESYNC_MAX_ATTEMPTS && mounted.current) {
        setTimeout(() => void doResync(attempt + 1), RESYNC_RETRY_MS);
      }
    },
    [tracker, commit],
  );

  const onResponse = useCallback(
    (res: KeystrokeResponse) => {
      if (!mounted.current) return;
      const store = useAppStore.getState();
      const stale = res.last_consumed_sequence < store.match.lastConsumedSequence;
      if (isKeystrokeAck(res)) {
        tracker.onAck(res);
        if (stale) {
          commit(rsRef.current);
          return;
        }
        const r = reconcileAck(rsRef.current, passageRef.current, res);
        commit(r);
        store.applyAck(res);
        // Compact ack (Req 43.17): any length/tail/digest divergence that cannot be patched.
        if (r.needsResync) void doResync();
      } else {
        tracker.onRejection(res);
        const r = reconcileRejection(rsRef.current, passageRef.current, res);
        commit(r);
        store.applyRejection(res);
        if (r.needsResync) void doResync();
      }
    },
    [tracker, commit, doResync],
  );

  fnRef.current.send = (k) => {
    getSocketClient()
      .keystroke(k)
      .then(onResponse)
      .catch(() => {
        /* no ack: the tracker's 2 s timer requests a resync */
      });
  };
  fnRef.current.resync = () => void doResync();

  // New match / reconnected mid-race: restart the tracker from the store.
  useEffect(() => {
    const m = useAppStore.getState().match;
    if (matchId && racing) {
      tracker.onMatchStarted(matchId);
      if (m.lastConsumedSequence > 0) tracker.onReconnect(m.lastConsumedSequence, `c${++connCounter.current}`);
    }
    commit({ confirmed: m.typedBuffer, pending: [] });
  }, [matchId, racing, tracker, commit]);

  // SUDDEN_SHIFT started on us: effect_started carries no positions, so fetch them with a resync.
  useEffect(() => {
    if (racing && shiftActive && shifted.length === 0) void doResync();
  }, [racing, shiftActive, shifted.length, doResync]);

  // Channel re-established while racing: discard in-flight keys and resync.
  const prevConnected = useRef(connected);
  useEffect(() => {
    const was = prevConnected.current;
    prevConnected.current = connected;
    if (was || !connected || !racing) return;
    const m = useAppStore.getState().match;
    tracker.onReconnect(m.lastConsumedSequence, `c${++connCounter.current}`);
    commit({ confirmed: m.typedBuffer, pending: [] });
    void doResync();
  }, [connected, racing, tracker, commit, doResync]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      tracker.dispose();
    };
  }, [tracker]);

  const enabled = racing && connected && myStatus === 'ACTIVE' && passage.length > 0;

  const press = useCallback(
    (key: string) => {
      if (!enabled) return;
      const sent = tracker.next(key);
      if (!sent) return;
      commit(
        addPending(
          rsRef.current,
          { eventId: sent.event_id, sequenceNumber: sent.sequence_number, key },
          passageRef.current,
        ),
      );
    },
    [enabled, tracker, commit],
  );

  return { displayed: predictBuffer(rs.confirmed, rs.pending, passage), passage, enabled, press };
}
