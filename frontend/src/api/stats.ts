import type { MatchesBody, StatsBody } from '../types/domain';
import { request } from './client';

export const getStats = (): Promise<StatsBody> => request<StatsBody>('/api/stats');

export const getMatches = (limit = 20): Promise<MatchesBody> =>
  request<MatchesBody>(`/api/matches?limit=${encodeURIComponent(String(limit))}`);
