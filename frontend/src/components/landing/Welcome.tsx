/**
 * Signed-out start screen: hero with sign-in, a live race preview, how a race
 * works, the two modes, the ten powerups, Google vs guest, and a final call.
 */
import { landing as t, welcome as w } from '../../copy';
import { usePendingGoogle } from '../../auth/googleFlow';
import { googleEnabled } from '../../auth/supabase';
import { useNavStore } from '../../state/nav';
import { POWERS } from '../../types/domain';
import GoogleButton from '../auth/GoogleButton';
import GuestNotice from '../auth/GuestNotice';
import BrushButton from '../kit/BrushButton';
import IllustrationCard from '../kit/IllustrationCard';
import InkBleed from '../kit/InkBleed';
import Stamp from '../kit/Stamp';
import TornPanel from '../kit/TornPanel';
import PowerArt from '../powers/PowerArt';
import { POWER_NAMES } from '../shop/powerInfo';
import HouseBackdrop from './HouseBackdrop';
import RacePreview from './RacePreview';

/** The hero pair keeps the names other screens and tests rely on; the closing pair has its own. */
function SignInButtons({ closing = false }: { closing?: boolean }) {
  const go = useNavStore((s) => s.go);
  const pad = closing ? 'px-8 py-3' : 'px-10 py-4 text-lg';
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
      {closing ? (
        googleEnabled && <GoogleButton className={pad} label={w.finalGoogle} />
      ) : (
        <GoogleButton className={pad} explainWhenUnavailable />
      )}
      <BrushButton variant={googleEnabled ? 'ghost' : 'primary'} onClick={() => go('username')} className={pad}>
        {closing ? w.finalGuest : t.guestPlay}
      </BrushButton>
    </div>
  );
}

function SectionHeading({ children }: { children: string }) {
  return (
    <InkBleed as="h2" className="font-display text-4xl leading-none text-bone sm:text-5xl">
      {children}
    </InkBleed>
  );
}

export default function Welcome() {
  const googleError = usePendingGoogle((s) => s.error);
  return (
    <>
      <HouseBackdrop>
        <main className="mx-auto grid w-full max-w-6xl items-center gap-10 px-4 py-12 sm:px-8 lg:min-h-[78vh] lg:grid-cols-[1.1fr_1fr]">
          <header className="flex flex-col gap-6">
            <p className="font-mono text-xs uppercase tracking-widest text-ash">{t.kicker}</p>
            <InkBleed as="h1" className="font-serif text-5xl font-bold leading-[1.05] tracking-tight text-bone lg:text-7xl">
              {t.headlineTop} <br />
              {t.headlineBottom}
            </InkBleed>
            <p className="max-w-xl text-lg text-ash">{w.heroLede}</p>
            <SignInButtons />
            {googleError && (
              <p role="alert" className="text-sm text-blood-text">
                {t.googleFailed}
              </p>
            )}
            <ul className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs uppercase tracking-widest text-ash">
              {w.perks.map((p) => (
                <li key={p} className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-1.5 w-1.5 bg-blood-text" />
                  {p}
                </li>
              ))}
            </ul>
          </header>
          <RacePreview />
        </main>
      </HouseBackdrop>

      <div className="bg-ink">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-20 px-4 py-16 sm:px-8">
          <section aria-labelledby="steps-h" className="flex flex-col gap-8">
            <h2 id="steps-h" className="font-mono text-xs uppercase tracking-widest text-ash">
              {w.stepsHeading}
            </h2>
            <ol className="grid gap-6 md:grid-cols-3">
              {w.steps.map((s, i) => (
                <li key={s.title} className="flex flex-col gap-3 border-t-2 border-blood pt-5">
                  <span aria-hidden="true" className="font-display text-5xl leading-none text-blood-text">
                    {i + 1}
                  </span>
                  <h3 className="font-serif text-2xl font-bold text-bone">{s.title}</h3>
                  <p className="text-ash">{s.body}</p>
                </li>
              ))}
            </ol>
          </section>

          <section aria-label={w.modesHeading} className="flex flex-col gap-8">
            <SectionHeading>{w.modesHeading}</SectionHeading>
            <div className="grid gap-6 md:grid-cols-2">
              {[
                { title: t.mp.title, blurb: w.mpBlurb, reward: w.mpReward, photo: 'hallway' as const, tilt: -2 },
                { title: t.vsAi.title, blurb: w.aiBlurb, reward: w.aiReward, photo: 'doll' as const, tilt: 2 },
              ].map((m) => (
                <TornPanel key={m.title} edges={['top', 'bottom']} className="flex items-center gap-5 px-5 py-8">
                  <IllustrationCard illustration={m.photo} tilt={m.tilt} className="w-32 shrink-0 sm:w-40" />
                  <div className="flex min-w-0 flex-col gap-2">
                    <h3 className="font-serif text-4xl font-bold uppercase leading-none tracking-wide text-bone">{m.title}</h3>
                    <p className="text-ash">{m.blurb}</p>
                    <p className="font-mono text-xs uppercase tracking-widest text-bone">{m.reward}</p>
                  </div>
                </TornPanel>
              ))}
            </div>
          </section>

          <section aria-label={w.powersHeading} className="flex flex-col gap-8">
            <div className="flex flex-col gap-3">
              <SectionHeading>{w.powersHeading}</SectionHeading>
              <p className="text-ash">{w.powersLede}</p>
            </div>
            <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" data-testid="power-showcase">
              {POWERS.map((p) => (
                <li key={p} className="flex flex-col items-center gap-2 border border-maroon bg-surface-1 px-3 py-5 text-center">
                  <PowerArt power={p} className="h-14 w-14" />
                  <span className="font-sans text-sm font-semibold text-bone">{POWER_NAMES[p]}</span>
                  <span className="text-xs text-ash">{w.powers[p]}</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label={w.compareHeading} className="flex flex-col gap-8">
            <SectionHeading>{w.compareHeading}</SectionHeading>
            <div className="grid gap-6 md:grid-cols-2">
              <TornPanel edges={['top', 'bottom']} className="relative flex flex-col gap-4 px-6 py-8">
                <Stamp rotate={6} className="absolute right-4 top-4">
                  {w.savedStamp}
                </Stamp>
                <h3 className="font-serif text-2xl font-bold text-bone">{w.googleColumn}</h3>
                <ul className="flex flex-col gap-2">
                  {w.googlePoints.map((p) => (
                    <li key={p} className="flex gap-3 text-bone">
                      <span aria-hidden="true" className="text-blood-text">
                        +
                      </span>
                      {p}
                    </li>
                  ))}
                </ul>
              </TornPanel>
              <TornPanel edges={['top', 'bottom']} className="flex flex-col gap-4 px-6 py-8">
                <h3 className="font-serif text-2xl font-bold text-bone">{w.guestColumn}</h3>
                <ul className="flex flex-col gap-2">
                  {w.guestPoints.map((p) => (
                    <li key={p} className="flex gap-3 text-ash">
                      <span aria-hidden="true">-</span>
                      {p}
                    </li>
                  ))}
                </ul>
                <GuestNotice />
              </TornPanel>
            </div>
          </section>

          <section aria-labelledby="final-h" className="flex flex-col items-start gap-6 border-t border-maroon pt-12">
            <h2 id="final-h" className="font-serif text-4xl font-bold text-bone sm:text-5xl">
              {w.finalHeading}
            </h2>
            <p className="text-lg text-ash">{w.finalLede}</p>
            <SignInButtons closing />
          </section>
        </div>
      </div>
    </>
  );
}
