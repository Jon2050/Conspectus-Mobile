// Announces that a persisted user setting changed, whichever module stores it.
const listeners = new Set<() => void>();

export const notifySettingsChanged = (): void => {
  listeners.forEach((listener) => listener());
};

export const onSettingsChanged = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
