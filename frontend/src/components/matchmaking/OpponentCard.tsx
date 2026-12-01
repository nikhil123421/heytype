/** One side of the "FREQUENCY LOCKED" pairing (Req 42.12). */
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
      className={`flex min-w-0 flex-1 flex-col gap-1 rounded border bg-surface p-5 ${
        you ? 'border-line' : 'border-accent'
      }`}
    >
      <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">
        {you ? 'You' : 'Opponent'}
      </p>
      <p
        className={`break-all font-display text-2xl font-semibold ${you ? 'text-ink' : 'text-accent'}`}
        data-testid={you ? 'self-username' : 'opponent-username'}
      >
        {username}
      </p>
    </section>
  );
}
