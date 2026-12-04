import type { ReactNode } from 'react';
import type { IllustrationName } from '../../illustrations';
import IllustrationCard from '../kit/IllustrationCard';
import InkBleed from '../kit/InkBleed';
import TornPanel from '../kit/TornPanel';

export interface ModeCardProps {
  /** Accessible name of the card region. */
  label: string;
  title: string;
  pitch: string;
  photo: IllustrationName;
  photoAlt?: string;
  tilt?: number;
  footer: string;
  testId: string;
  children: ReactNode;
}

/** One of the two equal game-mode cards on the start screen. */
export default function ModeCard({ label, title, pitch, photo, photoAlt, tilt = 0, footer, testId, children }: ModeCardProps) {
  return (
    <section aria-label={label} data-testid={testId} className="flex min-w-0">
      <TornPanel edges={['top', 'bottom']} className="flex w-full flex-col gap-5 px-5 py-9 sm:px-6">
        <div className="flex items-center gap-4">
          <IllustrationCard illustration={photo} alt={photoAlt} tilt={tilt} className="w-32 shrink-0 sm:w-40" />
          <div className="min-w-0">
            <InkBleed as="h2" className="font-serif text-2xl font-bold uppercase leading-none tracking-wide text-bone sm:text-3xl">
              {title}
            </InkBleed>
            <p className="mt-2 font-serif text-base italic text-ash">{pitch}</p>
          </div>
        </div>
        <div className="flex flex-1 flex-col gap-4">{children}</div>
        <p className="border-t border-maroon pt-3 font-mono text-xs uppercase tracking-widest text-ash">{footer}</p>
      </TornPanel>
    </section>
  );
}
