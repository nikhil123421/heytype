export const FRONTEND_DIR: string;
export interface Stack {
  apiUrl: string;
  appUrl: string;
  backendPort: number;
  frontendPort: number;
  mode: 'dev' | 'preview';
  stop: () => void;
}
export function startStack(opts?: { mode?: 'dev' | 'preview' }): Promise<Stack>;
