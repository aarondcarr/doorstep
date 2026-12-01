/**
 * The folder the site is served from, as an absolute URL: "/" locally,
 * "/doorstep/" on GitHub Pages. Resolved against the page, never against a
 * script's own URL, so the worker and lazy modules get the same answer.
 */
export const appBase = (): string => new URL(import.meta.env.BASE_URL, window.location.href).href;
