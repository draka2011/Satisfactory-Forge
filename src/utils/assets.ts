/**
 * Resolves a root-relative public asset path (e.g. "/profiles/vanilla/icons/...")
 * against Vite's BASE_URL so both local dev ("/") and GitHub Pages ("/Satisfactory-Forge/") work seamlessly.
 */
export function assetUrl(path: string): string {
  if (
    !path ||
    path.startsWith('http://') ||
    path.startsWith('https://') ||
    path.startsWith('data:') ||
    path.startsWith('/api/')
  ) {
    return path;
  }
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const cleanPath = path.replace(/^\/+/, '');
  return `${normalizedBase}${cleanPath}`;
}
