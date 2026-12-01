// Typed access to build-time environment variables.
// Only public origins belong here; never any database key or credential (Req 34.2).

function stripTrailingSlash(v: string): string {
  return v.replace(/\/+$/, "");
}

export interface AppConfig {
  apiBaseUrl: string;
  socketUrl: string;
}

export function readConfig(env: { VITE_API_BASE_URL?: string; VITE_SOCKET_URL?: string }): AppConfig {
  return {
    apiBaseUrl: stripTrailingSlash(env.VITE_API_BASE_URL || "http://localhost:8000"),
    socketUrl: stripTrailingSlash(env.VITE_SOCKET_URL || "http://localhost:8000"),
  };
}

export const config: AppConfig = readConfig(import.meta.env);
