// Verifies MSAL redirect configuration, session restoration, and normalized auth behavior.
import {
  BrowserAuthErrorCodes,
  InteractionRequiredAuthError,
  InteractionRequiredAuthErrorCodes,
  type AccountInfo,
  type AuthenticationResult,
} from '@azure/msal-browser';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthClient,
  createMsalConfiguration,
  resolveAuthRedirectUri,
} from './msalAuthClient';
import {
  AUTH_SESSION_RESUME_ATTEMPT_STORAGE_KEY,
  createAuthSessionResumeStore,
} from './authSessionResumeStore';
import { AUTH_REQUEST_SCOPES } from './scopes';

type CreateAuthClientArg = NonNullable<Parameters<typeof createAuthClient>[0]>;
type MsalInstance = NonNullable<CreateAuthClientArg['msalInstance']>;

interface MockMsalOptions {
  readonly redirectResult?: AuthenticationResult | null;
  readonly handleRedirectError?: unknown;
  readonly initialActiveAccount?: AccountInfo | null;
  readonly cachedAccounts?: AccountInfo[];
  readonly silentResult?: AuthenticationResult;
  readonly silentError?: unknown;
  readonly redirectError?: unknown;
  readonly loginRedirectError?: unknown;
  readonly logoutError?: unknown;
}

const createAccount = (username: string, homeAccountId: string): AccountInfo => ({
  homeAccountId,
  environment: 'login.microsoftonline.com',
  tenantId: 'tenant-id',
  username,
  localAccountId: `${homeAccountId}-local`,
  name: `Name ${username}`,
  loginHint: username,
});

const createAuthenticationResult = (
  account: AccountInfo,
  accessToken = 'token-value',
): AuthenticationResult => ({
  authority: 'https://login.microsoftonline.com/consumers',
  uniqueId: account?.localAccountId ?? 'unique-id',
  tenantId: account?.tenantId ?? 'tenant-id',
  scopes: ['Files.ReadWrite'],
  account,
  idToken: 'id-token',
  idTokenClaims: {},
  accessToken,
  fromCache: true,
  expiresOn: new Date('2099-01-01T00:00:00.000Z'),
  tokenType: 'Bearer',
  correlationId: 'correlation-id',
});

const createMockMsalInstance = (options: MockMsalOptions = {}) => {
  let activeAccount = options.initialActiveAccount ?? null;
  const cachedAccounts = options.cachedAccounts ?? [];

  const initialize = vi.fn(async () => {});
  const handleRedirectPromise = vi.fn(async () => {
    if (options.handleRedirectError !== undefined) {
      throw options.handleRedirectError;
    }

    return options.redirectResult ?? null;
  });
  const getActiveAccount = vi.fn(() => activeAccount);
  const setActiveAccount = vi.fn((account: AccountInfo | null) => {
    activeAccount = account;
  });
  const getAllAccounts = vi.fn(() => [...cachedAccounts]);
  const loginRedirect = vi.fn(async () => {
    if (options.loginRedirectError !== undefined) {
      throw options.loginRedirectError;
    }
  });
  const acquireTokenRedirect = vi.fn(async () => {
    if (options.redirectError !== undefined) {
      throw options.redirectError;
    }
  });
  const logoutRedirect = vi.fn(async () => {
    if (options.logoutError !== undefined) {
      throw options.logoutError;
    }
  });
  const acquireTokenSilent = vi.fn(async () => {
    if (options.silentError !== undefined) {
      throw options.silentError;
    }

    return (
      options.silentResult ??
      createAuthenticationResult(
        activeAccount ?? createAccount('fallback@example.com', 'fallback-home'),
        'silent-token',
      )
    );
  });

  const instance: MsalInstance = {
    initialize,
    handleRedirectPromise,
    getActiveAccount,
    setActiveAccount,
    getAllAccounts,
    loginRedirect,
    acquireTokenRedirect,
    logoutRedirect,
    acquireTokenSilent,
  };

  return {
    instance,
    handleRedirectPromise,
    setActiveAccount,
    loginRedirect,
    acquireTokenRedirect,
    logoutRedirect,
    acquireTokenSilent,
    getActiveAccountValue: (): AccountInfo | null => activeAccount,
  };
};

const createMemoryStorage = () => {
  const values = new Map<string, string>();

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
};

const createResumeStoreHarness = () => {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const store = createAuthSessionResumeStore({
    localStorage,
    sessionStorage,
    now: () => Date.parse('2026-07-26T12:00:00.000Z'),
  });

  return { localStorage, sessionStorage, store };
};

describe('createAuthClient', () => {
  it('pins redirect handling to the resolved app root', () => {
    expect(resolveAuthRedirectUri('http://localhost:5173', '/')).toBe('http://localhost:5173/');
    expect(resolveAuthRedirectUri('https://jon2050.de', '/conspectus/')).toBe(
      'https://jon2050.de/conspectus/',
    );
    expect(
      resolveAuthRedirectUri('https://jon2050.github.io', '/Conspectus-Mobile/previews/test/'),
    ).toBe('https://jon2050.github.io/Conspectus-Mobile/previews/test/');
  });

  it('uses the same explicit URI for sign-in callbacks and post-logout navigation', () => {
    const redirectUri = 'https://jon2050.de/conspectus/';

    expect(createMsalConfiguration('client-id', redirectUri).auth).toMatchObject({
      clientId: 'client-id',
      authority: 'https://login.microsoftonline.com/consumers',
      redirectUri,
      postLogoutRedirectUri: redirectUri,
    });
  });

  it('returns an unauthenticated session before initialization', () => {
    const mockMsal = createMockMsalInstance();
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    expect(client.getSession()).toEqual({
      isAuthenticated: false,
      account: null,
    });
  });

  it('restores active account from redirect result during initialization', async () => {
    const redirectAccount = createAccount('redirect@example.com', 'redirect-home');
    const existingAccount = createAccount('existing@example.com', 'existing-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: existingAccount,
      redirectResult: createAuthenticationResult(redirectAccount),
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    expect(mockMsal.handleRedirectPromise).toHaveBeenCalledTimes(1);
    expect(mockMsal.setActiveAccount).toHaveBeenCalledWith(redirectAccount);
    expect(client.getSession()).toEqual({
      isAuthenticated: true,
      account: {
        homeAccountId: redirectAccount.homeAccountId,
        username: redirectAccount.username,
        displayName: redirectAccount.name ?? null,
      },
    });
  });

  it('restores deterministic cached account when no active account exists', async () => {
    const accountZ = createAccount('zeta@example.com', 'zeta-home');
    const accountA = createAccount('alpha@example.com', 'alpha-home');
    const mockMsal = createMockMsalInstance({
      cachedAccounts: [accountZ, accountA],
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    expect(mockMsal.getActiveAccountValue()).toEqual(accountA);
  });

  it('automatically attempts a promptless session resume from a valid stored hint', async () => {
    const resumeHarness = createResumeStoreHarness();
    resumeHarness.store.save('remembered-home', 'remembered@example.com');
    const mockMsal = createMockMsalInstance();
    const client = createAuthClient({
      msalInstance: mockMsal.instance,
      sessionResumeStore: resumeHarness.store,
      redirectStartPageResolver: () => 'https://conspectus.local/#/accounts',
      isOnline: () => true,
    });

    await client.initialize();

    expect(mockMsal.loginRedirect).toHaveBeenCalledWith({
      scopes: [...AUTH_REQUEST_SCOPES],
      prompt: 'none',
      loginHint: 'remembered@example.com',
      redirectStartPage: 'https://conspectus.local/#/accounts',
    });
    expect(resumeHarness.store.readAttempt()).toEqual({
      homeAccountId: 'remembered-home',
      kind: 'session_resume',
    });
  });

  it('postpones the session resume while offline and performs it on the next attempt', async () => {
    const resumeHarness = createResumeStoreHarness();
    resumeHarness.store.save('remembered-home', 'remembered@example.com');
    const mockMsal = createMockMsalInstance();
    let isOnline = false;
    const client = createAuthClient({
      msalInstance: mockMsal.instance,
      sessionResumeStore: resumeHarness.store,
      redirectStartPageResolver: () => 'https://conspectus.local/#/accounts',
      isOnline: () => isOnline,
    });

    await expect(client.initialize()).rejects.toMatchObject({ code: 'network_error' });
    expect(mockMsal.loginRedirect).not.toHaveBeenCalled();

    isOnline = true;
    await client.initialize();
    expect(mockMsal.loginRedirect).toHaveBeenCalledOnce();
  });

  it('does not automatically resume without a valid stored hint', async () => {
    const resumeHarness = createResumeStoreHarness();
    const mockMsal = createMockMsalInstance();
    const client = createAuthClient({
      msalInstance: mockMsal.instance,
      sessionResumeStore: resumeHarness.store,
    });

    await client.initialize();

    expect(mockMsal.loginRedirect).not.toHaveBeenCalled();
  });

  it('stops a failed promptless session resume without creating a redirect loop', async () => {
    const resumeHarness = createResumeStoreHarness();
    resumeHarness.store.save('remembered-home', 'remembered@example.com');
    resumeHarness.store.claimAttempt('remembered-home', 'session_resume');
    const mockMsal = createMockMsalInstance({
      handleRedirectError: new InteractionRequiredAuthError(
        InteractionRequiredAuthErrorCodes.loginRequired,
        'login required',
      ),
    });
    const client = createAuthClient({
      msalInstance: mockMsal.instance,
      sessionResumeStore: resumeHarness.store,
    });

    await client.initialize();

    expect(client.getSession().isAuthenticated).toBe(false);
    expect(resumeHarness.store.read()).toBeNull();
    expect(mockMsal.loginRedirect).not.toHaveBeenCalled();
  });

  it('persists the redirect account hint and clears the automatic attempt marker', async () => {
    const resumeHarness = createResumeStoreHarness();
    resumeHarness.store.claimAttempt('redirect-home', 'session_resume');
    const redirectAccount = createAccount('redirect@example.com', 'redirect-home');
    const mockMsal = createMockMsalInstance({
      redirectResult: createAuthenticationResult(redirectAccount),
    });
    const client = createAuthClient({
      msalInstance: mockMsal.instance,
      sessionResumeStore: resumeHarness.store,
    });

    await client.initialize();

    expect(resumeHarness.store.read()).toMatchObject({
      homeAccountId: 'redirect-home',
      loginHint: 'redirect@example.com',
    });
    expect(
      resumeHarness.sessionStorage.getItem(AUTH_SESSION_RESUME_ATTEMPT_STORAGE_KEY),
    ).toBeNull();
  });

  it('acquires token silently when a session exists', async () => {
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
      silentResult: createAuthenticationResult(activeAccount, 'graph-token'),
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();
    const token = await client.getAccessToken(['Files.ReadWrite', 'Files.ReadWrite']);

    expect(token).toBe('graph-token');
    expect(mockMsal.acquireTokenSilent).toHaveBeenCalledWith({
      account: activeAccount,
      scopes: ['Files.ReadWrite'],
    });
    expect(mockMsal.loginRedirect).not.toHaveBeenCalled();
  });

  it('maps interaction-required token failures to the stable interaction_required code', async () => {
    const activeAccount = createAccount('active@example.com', 'active-home');
    const interactionError = new InteractionRequiredAuthError(
      InteractionRequiredAuthErrorCodes.loginRequired,
      'login required',
    );
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
      silentError: interactionError,
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    await expect(client.getAccessToken(['Files.ReadWrite'])).rejects.toMatchObject({
      code: 'interaction_required',
    });
  });

  it.each([
    BrowserAuthErrorCodes.authRequestNotSetError,
    BrowserAuthErrorCodes.blockIframeReload,
    BrowserAuthErrorCodes.emptyResponse,
    BrowserAuthErrorCodes.iframeClosedPrematurely,
    BrowserAuthErrorCodes.interactionInProgress,
    BrowserAuthErrorCodes.interactionInProgressCancelled,
    BrowserAuthErrorCodes.noTokenRequestCacheError,
    BrowserAuthErrorCodes.timedOut,
  ])('maps recoverable browser token failures (%s) to interaction_required', async (errorCode) => {
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
      silentError: {
        errorCode,
        errorMessage: `Recoverable token failure: ${errorCode}`,
      },
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    await expect(client.getAccessToken(['Files.ReadWrite'])).rejects.toMatchObject({
      code: 'interaction_required',
      message: 'User interaction is required to continue authentication.',
    });
  });

  it('maps network token failures to the stable network_error code', async () => {
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
      silentError: {
        errorCode: BrowserAuthErrorCodes.noNetworkConnectivity,
        errorMessage: 'Network unavailable',
      },
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    await expect(client.getAccessToken(['Files.ReadWrite'])).rejects.toMatchObject({
      code: 'network_error',
    });
  });

  it('maps unexpected token failures to unknown and preserves message text', async () => {
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
      silentError: new Error('unexpected token failure'),
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    await expect(client.getAccessToken(['Files.ReadWrite'])).rejects.toMatchObject({
      code: 'unknown',
      message: 'unexpected token failure',
    });
  });

  it('returns no_active_account when token is requested without an active session', async () => {
    const mockMsal = createMockMsalInstance();
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    await expect(client.getAccessToken(['Files.ReadWrite'])).rejects.toMatchObject({
      code: 'no_active_account',
    });
  });

  it('throws not_initialized before interactive auth operations are used', async () => {
    const mockMsal = createMockMsalInstance();
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await expect(client.signIn()).rejects.toMatchObject({ code: 'not_initialized' });
    await expect(client.attemptSessionResume('https://conspectus.local/')).rejects.toMatchObject({
      code: 'not_initialized',
    });
    await expect(client.signOut()).rejects.toMatchObject({ code: 'not_initialized' });
    await expect(client.getAccessToken(['Files.ReadWrite'])).rejects.toMatchObject({
      code: 'not_initialized',
    });
  });

  it('uses approved scopes and account picker prompt for sign-in', async () => {
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();
    await client.signIn();

    expect(mockMsal.loginRedirect).toHaveBeenCalledWith({
      scopes: [...AUTH_REQUEST_SCOPES],
      prompt: 'select_account',
    });
  });

  it('treats returning from the Microsoft page with the back button as no error', async () => {
    const cancellation = { errorCode: BrowserAuthErrorCodes.userCancelled };
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: createAccount('active@example.com', 'active-home'),
      loginRedirectError: cancellation,
      redirectError: cancellation,
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    await expect(client.signIn()).resolves.toBeUndefined();
    await expect(client.reauthenticate('https://conspectus.local/')).resolves.toBeUndefined();
  });

  it('re-authenticates the active account and returns to the requesting app screen', async () => {
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();
    await client.reauthenticate('https://jon2050.de/conspectus/#/transfers');

    expect(mockMsal.acquireTokenRedirect).toHaveBeenCalledWith({
      account: activeAccount,
      scopes: ['Files.ReadWrite'],
      redirectStartPage: 'https://jon2050.de/conspectus/#/transfers',
    });
    expect(mockMsal.loginRedirect).not.toHaveBeenCalled();
  });

  it('attempts token recovery automatically only once per browser session', async () => {
    const resumeHarness = createResumeStoreHarness();
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
    });
    const client = createAuthClient({
      msalInstance: mockMsal.instance,
      sessionResumeStore: resumeHarness.store,
    });

    await client.initialize();

    await expect(client.attemptSessionResume('https://conspectus.local/#/transfers')).resolves.toBe(
      true,
    );
    await expect(client.attemptSessionResume('https://conspectus.local/#/transfers')).resolves.toBe(
      false,
    );

    expect(mockMsal.acquireTokenRedirect).toHaveBeenCalledTimes(1);
    expect(mockMsal.acquireTokenRedirect).toHaveBeenCalledWith({
      account: activeAccount,
      scopes: ['Files.ReadWrite'],
      prompt: 'none',
      redirectStartPage: 'https://conspectus.local/#/transfers',
    });
  });

  it('requires the existing active account for safe re-authentication', async () => {
    const mockMsal = createMockMsalInstance();
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    await expect(
      client.reauthenticate('https://conspectus.local/#/accounts'),
    ).rejects.toMatchObject({
      code: 'no_active_account',
    });
    expect(mockMsal.acquireTokenRedirect).not.toHaveBeenCalled();
  });

  it('normalizes failures that prevent the re-authentication redirect', async () => {
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
      redirectError: {
        errorCode: BrowserAuthErrorCodes.noNetworkConnectivity,
        errorMessage: 'Network unavailable',
      },
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    await expect(
      client.reauthenticate('https://conspectus.local/#/accounts'),
    ).rejects.toMatchObject({
      code: 'network_error',
      message: 'Authentication network request failed. Check your connection and try again.',
    });
  });

  it('clears active account and logs out against the active account context', async () => {
    const resumeHarness = createResumeStoreHarness();
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
    });
    const client = createAuthClient({
      msalInstance: mockMsal.instance,
      sessionResumeStore: resumeHarness.store,
    });

    await client.initialize();
    await client.attemptSessionResume('https://conspectus.local/#/settings');
    await client.signOut();

    expect(mockMsal.setActiveAccount).toHaveBeenLastCalledWith(null);
    expect(mockMsal.logoutRedirect).toHaveBeenCalledWith({ account: activeAccount });
    expect(resumeHarness.store.read()).toBeNull();
    expect(resumeHarness.store.readAttempt()).toBeNull();
  });

  it('restores the prior active account when sign-out fails', async () => {
    const activeAccount = createAccount('active@example.com', 'active-home');
    const mockMsal = createMockMsalInstance({
      initialActiveAccount: activeAccount,
      logoutError: new Error('logout failed'),
    });
    const client = createAuthClient({ msalInstance: mockMsal.instance });

    await client.initialize();

    await expect(client.signOut()).rejects.toMatchObject({
      code: 'unknown',
      message: 'logout failed',
    });
    expect(mockMsal.setActiveAccount).toHaveBeenLastCalledWith(activeAccount);
  });
});
