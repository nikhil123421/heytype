import { guest as g } from '../../copy';

/** Small text tag next to a guest's name. */
export default function GuestTag() {
  return (
    <span data-testid="guest-tag" className="ml-2 border border-current px-1 font-mono text-[10px] font-bold tracking-widest">
      {g.tag}
    </span>
  );
}
