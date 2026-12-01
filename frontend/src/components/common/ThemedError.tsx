/** Themed error display (Req 32.7): what went wrong and what to do next. */
import { getErrorCopy } from './errorCopy';

export interface ThemedErrorProps {
  code: string | null | undefined;
  className?: string;
}

export default function ThemedError({ code, className = '' }: ThemedErrorProps) {
  const { title, action } = getErrorCopy(code);
  return (
    <div
      role="alert"
      data-error-code={code ?? 'unknown'}
      className={`rounded border border-danger bg-surface p-3 text-ink ${className}`}
    >
      <p className="font-semibold text-danger">{title}</p>
      <p className="text-sm text-ink-secondary">{action}</p>
    </div>
  );
}
