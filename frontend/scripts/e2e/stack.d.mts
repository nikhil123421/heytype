export const FRONTEND_DIR: string;
export interface Stack {
  apiUrl: string;
  appUrl: string;
  backendPort: number;
  frontendPort: number;
  mode: 'dev' | 'preview';
  ready: boolean;
  stop: () => void;
}
export function startStack(opts?: {
  mode?: 'dev' | 'preview';
  configOverrides?: Record<string, unknown>;
}): Promise<Stack>;
