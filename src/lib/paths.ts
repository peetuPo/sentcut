export const APP_BASE_URL = import.meta.env.BASE_URL;
const apiBaseUrl =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/u, '') ?? '';

export function assetUrl(path: string): string {
  return `${APP_BASE_URL}${path.replace(/^\/+/u, '')}`;
}

export function apiUrl(path: string): string {
  return `${apiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

export function routeUrl(route: string): string {
  return `${APP_BASE_URL}#/${route.replace(/^\/+/u, '')}`;
}
