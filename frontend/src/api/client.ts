import { config } from '../config';
import type { ApiErrorBody } from '../types/domain';
import { getToken } from './tokenStorage';

/** Non-2xx response (or network failure, status 0) with the uniform `{error_code, message}` body. */
export class ApiError extends Error {
  readonly status: number;
  readonly errorCode: string;

  constructor(status: number, errorCode: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errorCode = errorCode;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  /** Send the Bearer header (default true). Registration sends none. */
  auth?: boolean;
  /** Override the token (default: tokenStorage). */
  token?: string | null;
}

function isErrorBody(v: unknown): v is ApiErrorBody {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as ApiErrorBody).error_code === 'string' &&
    typeof (v as ApiErrorBody).message === 'string'
  );
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false) {
    const token = opts.token !== undefined ? opts.token : getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${config.apiBaseUrl}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server.');
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (isErrorBody(data)) throw new ApiError(res.status, data.error_code, data.message);
    throw new ApiError(res.status, 'http_error', 'Request failed.');
  }
  return data as T;
}
