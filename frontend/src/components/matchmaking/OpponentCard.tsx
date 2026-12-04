/** One side of the match-found pairing as a torn-edge illustration card (Req 42.12, 44.18). */
import { matchFound as t } from '../../copy';
import { IllustrationCard } from '../kit';

export interface OpponentCardProps {
  username: string;
  role: 'you' | 'opponent';
}

export default function OpponentCard({ username, role }: OpponentCardProps) {
  const you = role === 'you';
  return (
    <section
      aria-label={you ? t.you : 'Opponent'}
      data-testid={you ? 'self-card' : 'opponent-card'}
      className="flex min-w-0 flex-1 justify-center"
    >
      <IllustrationCard
        illustration={you ? 'silhouette' : 'door'}
        tilt={you ? -2 : 2}
        className="w-full max-w-[18rem]"
        caption={
          <>
            <span className="block text-xs font-semibold uppercase tracking-widest">{you ? t.youCaption : t.opponentCaption}</span>
            <span
              className="block break-all text-lg font-bold"
              data-testid={you ? 'self-username' : 'opponent-username'}
            >
              {username}
            </span>
          </>
        }
      />
    </section>
  );
}
