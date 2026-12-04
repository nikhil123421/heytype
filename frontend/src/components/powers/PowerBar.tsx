/**
 * Power activation interface (Req 15.9, 16.4, 16.5, 31.7).
 * Charges come from the store inventory (always replaced by server values).
 * The Power_Cooldown is derived from the server `start_time` of the caster's
 * last successful activation and the clock offset; it is display-only, the
 * server enforces it.
 */
import { useCallback, useRef, useState } from 'react';
import { fmt, powerBar as copy } from '../../copy';
import { playSfx } from '../../audio/sfx';
import { useKeyboardShortcuts, type PowerSlot } from '../../hooks/useKeyboardShortcuts';
import { serverNowMs } from '../../realtime/clockSync';
import { getSocketClient } from '../../realtime/socket';
import { useAppStore } from '../../state/store';
import { isSelfPower, type Power } from '../../types/domain';
import { refocusTypingInput } from '../arena/TypingInput';
import { useNow } from '../arena/useNow';
import PowerCard from './PowerCard';
import TargetSelector, { eligibleTargets, effectiveTarget } from './TargetSelector';

export const POWER_COOLDOWN_MS = 5000;

/** Themed copy lives in src/copy (Req 46.9). */
export const ACTIVATION_REJECTION_COPY: Record<string, string> = copy.rejections;

/** Notice text for a successful activation (blocked by a Ward / cleansed count), or null. */
export function activationNotice(res: { blocked?: boolean; cleansed?: number }): string | null {
  if (res.blocked) return copy.blocked;
  if (res.cleansed !== undefined) {
    return res.cleansed === 1 ? copy.cleansedOne : fmt(copy.cleansedMany, { n: res.cleansed });
  }
  return null;
}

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
  /** 1..4 follow the Loadout_Snapshot order (Req 45.8, 45.9). */
  const slots = useAppStore((s) => s.match.loadoutSnapshot);

  const [selected, setSelected] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null); // server epoch ms
  const [message, setMessage] = useState<string | null>(null);
  const busy = useRef(false);

  const needsSelector = slots.some((p) => !isSelfPower(p));
  const candidates = eligibleTargets(members, players, myId);
  const target = effectiveTarget(candidates, selected);
  const cooldownMs = cooldownUntil === null ? 0 : Math.max(0, cooldownUntil - serverNowMs(now, offset));
  const canAct = racing && myStatus === 'ACTIVE' && connected;

  const disabledReason = (power: Power): string | null => {
    if (!racing) return copy.notRacing;
    if (myStatus !== 'ACTIVE') return copy.notActive;
    if ((inventory[power] ?? 0) <= 0) return copy.noCharges;
    if (cooldownMs > 0) return fmt(copy.recovering, { s: Math.ceil(cooldownMs / 1000) });
    return null;
  };

  const activate = useCallback(
    async (power: Power) => {
      refocusTypingInput();
      const st = useAppStore.getState();
      const id = st.match.matchId;
      if (!id || busy.current) return;
      if ((st.session.inventory[power] ?? 0) <= 0) return;
      const needsTarget = !isSelfPower(power);
      if (needsTarget && target === null) {
        setMessage(candidates.length === 0 ? copy.noOpponent : copy.chooseTarget);
        return;
      }
      busy.current = true;
      setMessage(null);
      try {
        const res = await getSocketClient().activatePower({
          match_id: id,
          activation_request_id: newActivationRequestId(),
          power,
          ...(needsTarget && target !== null ? { target_player_id: target } : {}),
        });
        if (res.ok) {
          const s = useAppStore.getState();
          s.applyBalances({ inventory: { ...s.session.inventory, [power]: res.charges } });
          // A Ward-blocked ack has no start_time, but the server still starts the cooldown.
          const startedAt = Number.isFinite(res.start_time)
            ? res.start_time
            : serverNowMs(Date.now(), useAppStore.getState().connection.clockOffsetMs);
          setCooldownUntil(startedAt + POWER_COOLDOWN_MS);
          setSelected(null);
          setMessage(activationNotice(res));
          if (res.blocked) playSfx('blocked');
          else if (power === 'IRON_WILL') playSfx('ward');
          else playSfx('cast');
        } else if ('reason' in res) {
          useAppStore.getState().applyActivationRejected(res.reason);
          setMessage(ACTIVATION_REJECTION_COPY[res.reason] ?? copy.failed);
        } else {
          setMessage(res.message || copy.failed);
        }
      } catch {
        setMessage(copy.lost);
      } finally {
        busy.current = false;
      }
    },
    [target, candidates.length],
  );

  const onSlot = useCallback(
    (slot: PowerSlot) => {
      const power = slots[slot - 1];
      if (power !== undefined && canAct && disabledReason(power) === null) void activate(power);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canAct, activate, inventory, cooldownMs, racing, myStatus, slots],
  );
  useKeyboardShortcuts(onSlot);

  return (
    <section
      aria-label={copy.region}
      data-testid="power-bar"
      data-match-id={matchId ?? undefined}
      onMouseDown={(e) => e.preventDefault()}
      className="space-y-2 rounded-lg border border-maroon bg-surface-1 p-2.5 text-bone"
    >
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
        {/* Self_Powers take the caster as target: no selector when the loadout has no Offensive_Power (Req 45.13). */}
        {needsSelector ? (
          candidates.length > 0 ? (
            <TargetSelector candidates={candidates} selected={selected} onSelect={setSelected} />
          ) : (
            <p className="text-sm text-ash">{copy.noOpponent}</p>
          )
        ) : (
          <span />
        )}
        {cooldownMs > 0 && (
          <p data-testid="power-cooldown" className="font-mono text-sm tabular-nums text-ash">
            {fmt(copy.recovering, { s: Math.ceil(cooldownMs / 1000) })}
          </p>
        )}
      </div>
      {slots.length === 0 && <p className="text-sm text-ash">{copy.noLoadout}</p>}
      <ul className="grid grid-cols-4 gap-3">
        {slots.map((power, i) => {
          const charges = inventory[power] ?? 0;
          const reason = disabledReason(power) ?? (!connected ? copy.reconnecting : null);
          const disabled = reason !== null;
          return (
            <li key={power}>
              <PowerCard
                power={power}
                slot={i + 1}
                charges={charges}
                reason={disabled ? reason : null}
                cooldownSec={racing && cooldownMs > 0 ? Math.ceil(cooldownMs / 1000) : 0}
                onActivate={() => void activate(power)}
              />
            </li>
          );
        })}
      </ul>
      {message && (
        <p role="alert" data-testid="power-message" className="text-sm text-blood-text">
          {message}
        </p>
      )}
    </section>
  );
}