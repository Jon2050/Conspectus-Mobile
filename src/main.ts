import { mount } from 'svelte';
import { registerSW } from 'virtual:pwa-register';
import { RuntimeEnvError, loadRuntimeEnv, resolveCanonicalAppUrl } from '@shared';
import { registerServiceWorkerUpdates } from './features/app-shell/serviceWorkerUpdateRegistration';
import { syncRootDocumentLanguage } from './i18n';
import './app.css';
import App from './App.svelte';

const appRoot = document.getElementById('app');

if (!appRoot) {
  throw new Error('App mount target "#app" was not found.');
}

const renderStartupError = (message: string): void => {
  const section = document.createElement('section');
  section.className = 'startup-error';
  section.setAttribute('role', 'alert');
  section.setAttribute('aria-live', 'assertive');

  const heading = document.createElement('h1');
  heading.textContent = 'Startup configuration error';

  const paragraph = document.createElement('p');
  paragraph.textContent = message;

  section.append(heading, paragraph);
  appRoot.replaceChildren(section);
};

const resolveStartupErrorMessage = (error: unknown): string => {
  if (error instanceof RuntimeEnvError) {
    return error.message;
  }

  return 'The app failed to start due to an unexpected error. Check the browser console for details.';
};

let app: ReturnType<typeof mount> | undefined;

try {
  const canonicalUrl = resolveCanonicalAppUrl(window.location.href);
  // The production host cannot send `frame-ancestors`, so a framed document never starts the app.
  if (window.self !== window.top) {
    console.error('Conspectus Mobile does not run inside a frame.');
  } else if (canonicalUrl !== null) {
    window.location.replace(canonicalUrl);
  } else {
    syncRootDocumentLanguage();
    loadRuntimeEnv();
    registerServiceWorkerUpdates(registerSW);

    app = mount(App, {
      target: appRoot,
    });
  }
} catch (error) {
  console.error('App startup failed.', error);
  renderStartupError(resolveStartupErrorMessage(error));
}

export default app;
