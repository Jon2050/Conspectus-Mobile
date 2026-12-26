// Merges local settings, their last backed-up state and the backup file without losing entries.
import { isJsonObject, readField, type JsonObject, type JsonValue } from './settingsBackupDocument';

type Optional = JsonValue | undefined;
type Entry = JsonObject & { readonly id: string };

export interface MergeRules {
  /** Values that never replace a backed-up value unless the user changed them on this device. */
  readonly defaults?: JsonObject | undefined;
  /**
   * Objects that are taken from one side as a whole, with the fields that identify them.
   * Unknown data of the stored object is only kept while these fields stay the same.
   */
  readonly atomicFields?: Readonly<Record<string, readonly string[]>> | undefined;
  /** The field a section cannot exist without. If it is unchanged, a deletion elsewhere wins. */
  readonly identityField?: string | undefined;
}

export const isSameJson = (left: Optional, right: Optional): boolean => {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length && left.every((item, index) => isSameJson(item, right[index]))
    );
  }
  if (!isJsonObject(left) || !isJsonObject(right)) return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && isSameJson(left[key], right[key]))
  );
};

const isEntry = (value: Optional): value is Entry =>
  isJsonObject(value) && typeof value.id === 'string';

const isEntryList = (value: Optional): value is readonly Entry[] =>
  Array.isArray(value) && value.length > 0 && value.every(isEntry);

const asList = (value: Optional): readonly JsonValue[] =>
  Array.isArray(value) ? (value as readonly JsonValue[]) : [];

const findEntry = (value: Optional, id: string): Entry | undefined =>
  asList(value)
    .filter(isEntry)
    .find((entry) => entry.id === id);

const asObject = (value: Optional): JsonObject | undefined =>
  isJsonObject(value) ? value : undefined;

const toObject = (entries: readonly (readonly [string, Optional])[]): JsonObject =>
  Object.fromEntries(
    entries.filter((entry): entry is readonly [string, JsonValue] => entry[1] !== undefined),
  );

const allKeys = (...objects: readonly JsonObject[]): string[] => [
  ...new Set(objects.flatMap((value) => Object.keys(value))),
];

/** Writes the local value but keeps parts of the stored one that this version does not know. */
const replaceKnown = (remote: Optional, known: Optional, local: JsonValue): JsonValue => {
  if (!isJsonObject(remote) || !isJsonObject(known) || !isJsonObject(local)) return local;
  return toObject(
    allKeys(remote, local).map((key) => {
      const localField = readField(local, key);
      const knownField = readField(known, key);
      if (localField !== undefined) {
        return [key, replaceKnown(readField(remote, key), knownField, localField)];
      }
      return [key, knownField === undefined ? readField(remote, key) : undefined];
    }),
  );
};

const isSameIn = (fields: readonly string[], left: Optional, right: Optional): boolean =>
  fields.every((field) =>
    isSameJson(readField(asObject(left), field), readField(asObject(right), field)),
  );

interface MergeInput {
  /** The local value of the last confirmed backup. */
  readonly base: Optional;
  /** What uploads with an unknown outcome may have stored; the same as `base` if there are none. */
  readonly attempt: Optional;
  readonly local: Optional;
  /** The stored value exactly as read, and the part of it that this version understands. */
  readonly remote: Optional;
  readonly known: Optional;
}

const mapInput = (
  { base, attempt, local, remote, known }: MergeInput,
  select: (value: Optional) => Optional,
): MergeInput => ({
  base: select(base),
  attempt: select(attempt),
  local: select(local),
  remote: select(remote),
  known: select(known),
});

const selectField = (input: MergeInput, key: string): MergeInput =>
  mapInput(input, (value) => readField(asObject(value), key));

const selectEntry = (input: MergeInput, id: string): MergeInput =>
  mapInput(input, (value) => findEntry(value, id));

const mergeEntries = (input: MergeInput): Optional => {
  const { local, remote } = input;
  const stored = asList(remote);
  const storedIds = new Set(stored.filter(isEntry).map((entry) => entry.id));
  const merged = [
    ...stored.map((entry) =>
      isEntry(entry) ? mergeForBackup({ ...selectEntry(input, entry.id), remote: entry }) : entry,
    ),
    ...asList(local)
      .filter(isEntry)
      .filter((entry) => !storedIds.has(entry.id))
      .map((entry) => mergeForBackup(selectEntry(input, entry.id))),
  ].filter((entry) => entry !== undefined);
  return merged.length === 0 && local === undefined ? undefined : merged;
};

/**
 * Applies the changes made on this device since the last backup to the stored value.
 * Everything else in the stored value, including unknown data, is returned untouched.
 */
export const mergeForBackup = (input: MergeInput, rules: MergeRules = {}): Optional => {
  const { base, attempt, local, remote, known } = input;
  if (
    [local, known, base, attempt].some(isEntryList) &&
    (remote === undefined || Array.isArray(remote))
  ) {
    return mergeEntries(input);
  }

  if (isJsonObject(local) && isJsonObject(remote) && isJsonObject(known)) {
    return toObject(
      allKeys(remote, local).map((key) => {
        const field = selectField(input, key);
        const identity = rules.atomicFields?.[key];
        if (identity !== undefined) return [key, mergeWhole(field, { identity })];
        return [
          key,
          field.local !== undefined && isSameJson(field.local, readField(rules.defaults, key))
            ? mergeWhole(field, { localIsDefault: true })
            : mergeForBackup(field),
        ];
      }),
    );
  }

  return mergeWhole(
    input,
    rules.identityField === undefined ? {} : { identity: [rules.identityField] },
  );
};

const mergeWhole = (
  { base, attempt, local, remote, known }: MergeInput,
  {
    identity = [],
    localIsDefault = false,
  }: { readonly identity?: readonly string[]; readonly localIsDefault?: boolean } = {},
): Optional => {
  if (local === undefined) {
    return base === undefined && attempt === undefined ? remote : undefined;
  }
  const isUnchanged = isSameJson(base, local) && isSameJson(attempt, local);
  if (remote === undefined) {
    // Unchanged here but gone from the file: another device deleted it.
    const isDeleted =
      isUnchanged ||
      (identity.length > 0 &&
        base !== undefined &&
        isSameIn(identity, base, local) &&
        isSameIn(identity, attempt, local));
    return isDeleted ? undefined : local;
  }
  if (isSameJson(local, known)) return remote;
  // Without a base, neither a default nor data of a newer version may be replaced.
  const localWins =
    base === undefined
      ? known !== undefined &&
        (!localIsDefault || (attempt !== undefined && !isSameJson(attempt, local)))
      : !isUnchanged;
  if (!localWins) return remote;
  return isSameIn(identity, local, known) ? replaceKnown(remote, known, local) : local;
};

/** Prefers the backup. Local values it lacks stay, unless exactly these were backed up before. */
export const mergeForRestore = (input: MergeInput, rules: MergeRules = {}): Optional => {
  const { base, local, remote, known } = input;
  if (local === undefined) return known;
  if ([local, known].some(isEntryList) && (remote === undefined || Array.isArray(remote))) {
    const knownIds = new Set(
      asList(known)
        .filter(isEntry)
        .map(({ id }) => id),
    );
    return [
      ...asList(known),
      ...asList(local)
        .filter(isEntry)
        .filter(({ id }) => !knownIds.has(id))
        .filter(({ id }) => mergeForRestore(selectEntry(input, id)) !== undefined),
    ];
  }
  if (known === undefined) {
    // Data that this version cannot read is not a deletion.
    if (remote !== undefined) return local;
    const { identityField } = rules;
    // An upload with an unknown outcome does not count: it may never have reached the file.
    const isDeleted =
      base !== undefined &&
      (identityField === undefined
        ? isSameJson(base, local)
        : isSameIn([identityField], base, local));
    return isDeleted ? undefined : local;
  }
  if (!isJsonObject(local) || !isJsonObject(known)) return known;
  return toObject(
    allKeys(known, local).map((key) => {
      const field = selectField(input, key);
      const isAtomic = rules.atomicFields?.[key] !== undefined;
      return [key, isAtomic && field.known !== undefined ? field.known : mergeForRestore(field)];
    }),
  );
};

/** Reduces local settings to what the backup also contains, the common state after a restore. */
export const selectShared = (local: Optional, known: Optional): Optional => {
  if (local === undefined || known === undefined) return undefined;
  if (isEntryList(local)) {
    return local.filter(({ id }) => findEntry(known, id) !== undefined);
  }
  if (!isJsonObject(local) || !isJsonObject(known)) return local;
  return toObject(
    Object.keys(local).map((key) => [key, selectShared(local[key], readField(known, key))]),
  );
};

// Present, but different from every real value.
const UNCLEAR = '\u0000unclear';

/**
 * Combines two states of which either may be stored. Whatever they do not share becomes unclear, so
 * a later merge neither overlooks a deletion nor takes a changed value for an unchanged one.
 */
export const combineAttempts = (left: Optional, right: Optional): Optional => {
  if (isSameJson(left, right)) return left;
  if ([left, right].some(isEntryList)) {
    const ids = new Set([...asList(left), ...asList(right)].filter(isEntry).map(({ id }) => id));
    return [...ids].map((id) => ({
      ...(combineAttempts(findEntry(left, id), findEntry(right, id)) as JsonObject),
      id,
    }));
  }
  if (isJsonObject(left ?? right) && isJsonObject(right ?? left)) {
    const [first, second] = [asObject(left), asObject(right)];
    return toObject(
      allKeys(first ?? {}, second ?? {}).map((key) => [
        key,
        combineAttempts(readField(first, key), readField(second, key)),
      ]),
    );
  }
  return UNCLEAR;
};

/** Whether a restored value arrived in storage; fields that the backup lacks do not matter. */
export const isRestored = (target: Optional, stored: Optional): boolean =>
  isJsonObject(target)
    ? Object.keys(target).every((key) => isRestored(target[key], readField(asObject(stored), key)))
    : isSameJson(target, stored) ||
      (Array.isArray(target) && target.length === 0 && stored === undefined);
