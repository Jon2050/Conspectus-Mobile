/**
 * The web host also serves the app under `www.`, where Microsoft rejects the sign-in and an installed
 * app would get its own storage. Returns the address without `www.`, or null when it already fits.
 */
export const resolveCanonicalAppUrl = (currentUrl: string): string | null => {
  const url = new URL(currentUrl);
  if (!url.hostname.startsWith('www.')) return null;
  url.hostname = url.hostname.slice('www.'.length);
  return url.toString();
};
