import { guest as g } from '../../copy';
import GoogleButton from '../auth/GoogleButton';
import { IllustrationCard, InkBleed, TornPanel } from '../kit';

/** Archive for guests: nothing is recorded, so offer Google sign-in instead of stats. */
export default function GuestArchive() {
  return (
    <TornPanel
      role="status"
      data-testid="archive-guest"
      className="mb-3 flex w-full flex-col items-center gap-6 p-8 text-center sm:flex-row sm:text-left"
    >
      <IllustrationCard illustration="room" tilt={-2} className="w-56 shrink-0" />
      <div className="flex flex-col items-center gap-3 sm:items-start">
        <InkBleed as="p" className="font-display text-4xl tracking-wide text-bone">{g.archiveHeading}</InkBleed>
        <p className="font-serif text-lg text-ash">{g.archiveLine}</p>
        <GoogleButton />
      </div>
    </TornPanel>
  );
}
