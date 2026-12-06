import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, apiGet } from '../../lib/api-client';
import type { LivenessResponse, ReadinessResponse } from './types';

export type SystemStatus =
  | { state: 'loading' }
  | { state: 'online'; liveness: LivenessResponse; readiness: ReadinessResponse; checkedAt: Date }
  | { state: 'offline'; message: string; checkedAt: Date };

/** Polls the backend liveness + readiness endpoints. */
export function useSystemStatus(pollIntervalMs = 15_000) {
  const [status, setStatus] = useState<SystemStatus>({ state: 'loading' });
  const controllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    try {
      const [liveness, readiness] = await Promise.all([
        apiGet<LivenessResponse>('/api/health', { signal: controller.signal }),
        apiGet<ReadinessResponse>('/api/health/ready', {
          signal: controller.signal,
          acceptStatuses: [503],
        }),
      ]);
      setStatus({ state: 'online', liveness, readiness, checkedAt: new Date() });
    } catch (error) {
      if (controller.signal.aborted) return;
      const message =
        error instanceof ApiError ? error.message : 'Unexpected error while checking the API';
      setStatus({ state: 'offline', message, checkedAt: new Date() });
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), pollIntervalMs);
    return () => {
      window.clearInterval(timer);
      controllerRef.current?.abort();
    };
  }, [refresh, pollIntervalMs]);

  return { status, refresh };
}
