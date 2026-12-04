/**
 * Decorative race preview on the signed-out start screen: a page that types
 * itself, two lanes that race and a clock that counts down, on a loop.
 * Nothing flashes: the caret is solid and the loop restarts after a pause.
 * Reduced motion shows a still frame halfway through.
 */
import { useEffect, useState } from 'react';
import { welcome as w } from '../../copy';
import { useMotionPresets } from '../../hooks/useMotionPresets';
import TornPanel from '../kit/TornPanel';

const TEXT = w.previewPassage;
const STEP_MS = 90; // about 65 WPM
const RIVAL_RATIO = 0.82; // the rival is a little slower
const HOLD_MS = 2200; // pause on the finished page before the loop restarts
const CURSE_AT = 0.45; // the rival's curse lands at this point of the page
const CURSE_FOR = 0.18; // and lasts for this share of the page

function clock(fraction: number): string {
  const left = Math.max(0, Math.round(120 * (1 - fraction)));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

export default function RacePreview() {
  const { reduced } = useMotionPresets();
  const [typed, setTyped] = useState(reduced ? Math.floor(TEXT.length / 2) : 0);

  useEffect(() => {
    if (reduced) {
      setTyped(Math.floor(TEXT.length / 2));
      return;
    }
    let n = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      n += 1;
      if (n > TEXT.length) {
        timer = setTimeout(() => {
          n = 0;
          setTyped(0);
          timer = setTimeout(tick, STEP_MS);
        }, HOLD_MS);
        return;
      }
      setTyped(n);
      timer = setTimeout(tick, STEP_MS);
    };
    timer = setTimeout(tick, STEP_MS);
    return () => clearTimeout(timer);
  }, [reduced]);

  const you = typed / TEXT.length;
  const rival = Math.min(1, you * RIVAL_RATIO);
  const cursed = you >= CURSE_AT && you < CURSE_AT + CURSE_FOR;

  return (
    <figure aria-label={w.previewLabel} data-testid="race-preview" className="w-full">
      <TornPanel edges={['top', 'bottom']} className="flex flex-col gap-5 px-5 py-8 sm:px-6">
        <div className="flex items-center justify-between font-mono text-xs uppercase tracking-widest text-ash" aria-hidden="true">
          <span>{w.previewLabel}</span>
          <span>
            {w.previewTimer}{' '}
            <span className={`text-2xl tabular-nums ${you > 0.9 ? 'text-amber' : 'text-bone'}`}>{clock(you)}</span>
          </span>
        </div>

        <div aria-hidden="true" className="flex flex-col gap-2">
          {[
            { name: w.previewYou, value: you },
            { name: w.previewRival, value: rival },
          ].map((lane) => (
            <div key={lane.name} className="flex items-center gap-3">
              <span className="w-14 font-mono text-xs tracking-widest text-ash">{lane.name}</span>
              <span className="relative h-1.5 flex-1 bg-surface-3">
                <span
                  className="absolute inset-y-0 left-0 bg-blood-text transition-[width] duration-100 ease-linear"
                  style={{ width: `${Math.round(lane.value * 100)}%` }}
                />
              </span>
            </div>
          ))}
        </div>

        <p
          aria-hidden="true"
          className={`min-h-[7.5rem] border border-maroon bg-ink/80 p-4 font-mono text-base leading-relaxed transition-transform duration-300 sm:text-lg ${cursed && !reduced ? '[transform:scaleX(-1)]' : ''}`}
        >
          <span className="text-bone">{TEXT.slice(0, typed)}</span>
          <span className="inline-block h-[1.1em] w-[2px] translate-y-[0.15em] bg-bone" />
          <span className="text-ash">{TEXT.slice(typed)}</span>
        </p>

        <p aria-hidden="true" className={`h-5 font-mono text-xs uppercase tracking-widest ${cursed ? 'text-blood-text' : 'text-transparent'}`}>
          {w.previewCurse}
        </p>
        <figcaption className="sr-only">{w.heroLede}</figcaption>
      </TornPanel>
    </figure>
  );
}
