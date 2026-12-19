import { Capacitor } from '@capacitor/core';

const DEFAULT_REMOTE_API_ORIGIN =
  'https://ais-pre-hktm7jzli3zaczkhedgduk-1045548156113.asia-east1.run.app';

export function getApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const configuredOrigin = (
    import.meta.env.VITE_API_BASE_URL as string | undefined
  )?.trim();

  if (configuredOrigin) {
    return `${configuredOrigin.replace(/\/+$/, '')}${normalizedPath}`;
  }

  if (Capacitor.isNativePlatform()) {
    return `${DEFAULT_REMOTE_API_ORIGIN}${normalizedPath}`;
  }

  return normalizedPath;
}
