import type { HTMLAttributes, ReactNode } from 'react';
import TornEdge from './TornEdge';

export interface TornPanelProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  /** Torn edges to draw. */
  edges?: ReadonlyArray<'top' | 'bottom'>;
}

/** Panel with displaced torn-paper edges. Content stays outside the filter. */
export default function TornPanel({ children, edges = ['bottom'], className = '', ...rest }: TornPanelProps) {
  return (
    <div className={`relative bg-surface-2 text-bone ${className}`} {...rest}>
      {edges.map((e) => (
        <TornEdge key={e} position={e} fill="#1C1718" />
      ))}
      {children}
    </div>
  );
}
