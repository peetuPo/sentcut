export const APP_BASE_URL = import.meta.env.BASE_URL;

export function assetUrl(path: string): string {
  return `${APP_BASE_URL}${path.replace(/^\/+/u, '')}`;
}

export function routeUrl(route: string): string {
  return `${APP_BASE_URL}#/${route.replace(/^\/+/u, '')}`;
}
