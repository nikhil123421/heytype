/**
 * Power activation interface (Req 15.9, 16.4, 16.5, 31.7).
 * Charges come from the store inventory (always replaced by server values).
 * The Power_Cooldown is derived from the server `start_time` of the caster's
 * last successful activation and the clock offset; it is display-only, the
 * server enforces it.
 */
import { useCallback, useRef, useState } from 'react';
import { useKeyboardShortcuts, type PowerSlot } from '../../hooks/useKeyboardShortcuts';
import { serverNowMs } from '../../realtime/clockSync';
import { getSocketClient } from '../../realtime/socket';
import { useAppStore } from '../../state/store';
import { POWERS, type Power } from '../../types/domain';
import { useNow } from '../arena/useNow';
import { POWER_NAMES, PowerIcon } from '../shop/powerInfo';
import TargetSelector, { eligibleTargets, effectiveTarget } from './TargetSelector';

export const POWER_COOLDOWN_MS = 5000;

/** Minimal themed copy (to be unified with the shared error copy of task 15.8). */
export const ACTIVATION_REJECTION_COPY: Record<string, string> = {
  NOT_MEMBER: 'You are not part of this room.',
  WRONG_MATCH: 'That race is not the current one.',
  MATCH_CLOSED: 'That race is over.',
  DUPLICATE_REQUEST: 'That curse was already cast.',
  RATE_LIMITED: 'Too many curses at once. Wait a moment.',
  INVALID_POWER: 'That power does not exist.',
  NOT_RACING: 'Curses can only be cast during a race.',
  CASTER_FINISHED: 'You already finished. The curse cannot be cast.',
  CASTER_DNF: 'You are out of the race. The curse cannot be cast.',
  INVALID_TARGET: 'That is not a valid target.',
  TARGET_UNAVAILABLE: 'That opponent cannot be cursed right now.',
  COOLDOWN: 'Your dark magic is still recovering.',
  NO_CHARGE: 'You have no charges of that curse. Visit the shop.',
  ALREADY_ACTIVE: 'That curse already afflicts this opponent.',
};

const ID_CHARS = /[^A-Za-z0-9_-]/g;
/** 8-64 chars from [A-Za-z0-9_-] (Req Glossary: Activation_Request_Id). */
export function newActivationRequestId(): string {
  return `act-${globalThis.crypto.randomUUID().replace(ID_CHARS, '')}`;
}

export default function PowerBar() {
  const now = useNow(250);
  const inventory = useAppStore((s) => s.session.inventory);
  const myId = useAppStore((s) => s.session.playerId);
  const matchId = useAppStore((s) => s.match.matchId);
  const racing = useAppStore((s) => s.match.matchState === 'RACING');
  const members = useAppStore((s) => s.room.members);
  const players = useAppStore((s) => s.match.players);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const connected = useAppStore((s) => s.connection.status === 'connected');
  const myStatus = useAppStore((s) => (myId ? s.match.players[myId]?.status : undefined)) ?? 'ACTIVE';

  const [selected, setSelected] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null); // server epoch ms
  const [message, setMessage] = useState<string | null>(null);
  const busy = useRef(false);

  const candidates = eligibleTargets(members, players, myId);
  const target = effectiveTarget(candidates, selected);
  const cooldownMs = cooldownUntil === null ? 0 : Math.max(0, cooldownUntil - serverNowMs(now, offset));
  const canAct = racing && myStatus === 'ACTIVE' && connected;

  const disabledReason = (power: Power): string | null => {
    if (!racing) return 'Curses can only be cast during a race.';
    if (myStatus !== 'ACTIVE') return 'You are no longer racing.';
    if ((inventory[power] ?? 0) <= 0) return 'No charges left.';
    if (cooldownMs > 0) return `Recovering: ${Math.ceil(cooldownMs / 1000)}s`;
    return null;
  };

  const activate = useCallback(
    async (power: Power) => {
      const st = useAppStore.getState();
      const id = st.match.matchId;
      if (!id || busy.current) return;
      if ((st.session.inventory[power] ?? 0) <= 0) return;
      if (target === null) {
        setMessage(candidates.length === 0 ? 'No living opponent to curse.' : 'Choose a target first.');
        return;
      }
      busy.current = true;
      setMessage(null);
      try {
        const res = await getSocketClient().activatePower({
          match_id: id,
          activation_request_id: newActivationRequestId(),
          power,
          target_player_id: target,
        });
        if (res.ok) {
          const s = useAppStore.getState();
          s.applyBalances({ inventory: { ...s.session.inventory, [power]: res.charges } });
          setCooldownUntil(res.start_time + POWER_COOLDOWN_MS);
          setSelected(null);
        } else if ('reason' in res) {
          useAppStore.getState().applyActivationRejected(res.reason);
          setMessage(ACTIVATION_REJECTION_COPY[res.reason] ?? 'The curse failed.');
        } else {
          setMessage(res.message || 'The curse failed.');
        }
      } catch {
        setMessage('The curse was lost in the void. Try again.');
      } finally {
        busy.current = false;
      }
    },
    [target, candidates.length],
  );

  const onSlot = useCallback(
    (slot: PowerSlot) => {
      const power = POWERS[slot - 1];
      if (canAct && disabledReason(power) === null) void activate(power);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canAct, activate, inventory, cooldownMs, racing, myStatus],
  );
  useKeyboardShortcuts(onSlot);

  return (
    <section
      aria-label="Powers"
      data-testid="power-bar"
      data-match-id={matchId ?? undefined}
      className="space-y-3 rounded-lg border border-line bg-surface p-4 text-ink"
    >
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        {candidates.length > 0 ? (
          <TargetSelector candidates={candidates} selected={selected} onSelect={setSelected} />
        ) : (
          <p className="text-sm text-ink-secondary">No living opponent to curse.</p>
        )}
        {cooldownMs > 0 && (
          <p data-testid="power-cooldown" className="font-mono text-sm tabular-nums text-warn">
            Recovering: {Math.ceil(cooldownMs / 1000)}s
          </p>
        )}
      </div>
      <ul className="grid grid-cols-4 gap-3">
        {POWERS.map((power, i) => {
          const charges = inventory[power] ?? 0;
          const reason = disabledReason(power) ?? (!connected ? 'Reconnecting...' : null);
          const disabled = reason !== null;
          return (
            <li key={power}>
              <button
                type="button"
                data-testid={`power-${power}`}
                disabled={disabled}
                title={reason ?? `${POWER_NAMES[power]} (Alt+${i + 1})`}
                aria-keyshortcuts={`Alt+${i + 1}`}
                onClick={() => void activate(power)}
                className="t-fast flex w-full items-center gap-2 rounded-md border border-line bg-raised px-3 py-2 text-left text-sm text-ink enabled:hover:border-accent disabled:opacity-60"
              >
                <PowerIcon power={power} className="h-6 w-6 shrink-0 text-accent" />
                <span className="min-w-0 flex-1 truncate">{POWER_NAMES[power]}</span>
                <span data-testid={`charges-${power}`} className="font-mono font-bold tabular-nums text-warn">
                  ×{charges}
                </span>
                <kbd className="rounded border border-line px-1 font-mono text-xs text-ink-secondary">Alt+{i + 1}</kbd>
              </button>
            </li>
          );
        })}
      </ul>
      {message && (
        <p role="alert" data-testid="power-message" className="text-sm text-danger">
          {message}
        </p>
      )}
    </section>
  );
}