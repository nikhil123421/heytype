/** One side of the match-found pairing as a torn-edge photo card (Req 42.12, 44.18). */
import { PhotoCard } from '../kit';

export interface OpponentCardProps {
  username: string;
  role: 'you' | 'opponent';
}

export default function OpponentCard({ username, role }: OpponentCardProps) {
  const you = role === 'you';
  return (
    <section
      aria-label={you ? 'You' : 'Opponent'}
      data-testid={you ? 'self-card' : 'opponent-card'}
      className="flex min-w-0 flex-1 justify-center"
    >
      <PhotoCard
        image={you ? 'silhouette' : 'door'}
        tilt={you ? -2 : 2}
        sizes="(min-width: 1024px) 280px, 40vw"
        className="w-full max-w-[18rem]"
        caption={
          <>
            <span className="block text-xs font-semibold uppercase tracking-widest">{you ? 'YOU' : 'OPPONENT'}</span>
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
