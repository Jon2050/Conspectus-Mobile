// Implements read-only category-group queries while tolerating minimal schemas without group tables.
import type { QueryExecResult } from 'sql.js';

import type { BrowserDbRuntime, CategoryGroupRecord } from './types';
import { DbRuntimeError, toDbRuntimeError } from './dbRuntimeErrors';
import { resolveAppBrowserDbRuntime } from './browserDbRuntime';

const CATEGORY_GROUP_TABLES_SQL = `
  SELECT name
  FROM sqlite_master
  WHERE type = 'table'
    AND name IN ('category_group', 'category__category_group');
`;

const ALL_CATEGORY_GROUPS_SQL = `
  SELECT category_group_id, group_name
  FROM category_group
  ORDER BY LOWER(COALESCE(group_name, '')) ASC, category_group_id ASC;
`;

const CATEGORY_GROUP_MEMBERS_SQL = `
  SELECT category_group_id, category_id
  FROM category__category_group
  ORDER BY category_group_id ASC, category_id ASC;
`;

const GROUP_COLUMNS = ['category_group_id', 'group_name'] as const;
const MEMBER_COLUMNS = ['category_group_id', 'category_id'] as const;

const hasExpectedColumns = (actual: readonly string[], expected: readonly string[]): boolean =>
  actual.length === expected.length &&
  expected.every((expectedColumn, index) => actual[index] === expectedColumn);

const toInteger = (value: unknown, fieldName: string): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new DbRuntimeError(
      'db_query_failed',
      `Expected "${fieldName}" to be a safe integer in category-group query results.`,
    );
  }

  return value;
};

const toGroupName = (value: unknown): string => {
  if (value === null) {
    return '';
  }

  if (typeof value !== 'string') {
    throw new DbRuntimeError(
      'db_query_failed',
      'Expected "group_name" to be a string or null in category-group query results.',
    );
  }

  return value;
};

const listPresentTables = (results: readonly QueryExecResult[]): ReadonlySet<string> => {
  const firstResult = results[0];
  if (firstResult === undefined) {
    return new Set();
  }

  const names = new Set<string>();
  for (const row of firstResult.values) {
    if (typeof row[0] === 'string') {
      names.add(row[0]);
    }
  }
  return names;
};

const mapCategoryGroups = (
  results: readonly QueryExecResult[],
): readonly { readonly categoryGroupId: number; readonly name: string }[] => {
  const firstResult = results[0];
  if (firstResult === undefined) {
    return [];
  }

  if (!hasExpectedColumns(firstResult.columns, GROUP_COLUMNS)) {
    throw new DbRuntimeError(
      'db_query_failed',
      'Category-group query result columns did not match the expected projection.',
    );
  }

  return firstResult.values.map((row, rowIndex) => {
    if (row.length !== GROUP_COLUMNS.length) {
      throw new DbRuntimeError(
        'db_query_failed',
        `Category-group row at index ${rowIndex} had an unexpected number of columns.`,
      );
    }

    return {
      categoryGroupId: toInteger(row[0], 'category_group_id'),
      name: toGroupName(row[1]),
    };
  });
};

const mapCategoryGroupMembers = (
  results: readonly QueryExecResult[],
): ReadonlyMap<number, number[]> => {
  const membersByGroup = new Map<number, number[]>();
  const firstResult = results[0];
  if (firstResult === undefined) {
    return membersByGroup;
  }

  if (!hasExpectedColumns(firstResult.columns, MEMBER_COLUMNS)) {
    throw new DbRuntimeError(
      'db_query_failed',
      'Category-group membership columns did not match the expected projection.',
    );
  }

  firstResult.values.forEach((row, rowIndex) => {
    if (row.length !== MEMBER_COLUMNS.length) {
      throw new DbRuntimeError(
        'db_query_failed',
        `Category-group membership row at index ${rowIndex} had an unexpected number of columns.`,
      );
    }

    const groupId = toInteger(row[0], 'category_group_id');
    const categoryId = toInteger(row[1], 'category_id');
    const existing = membersByGroup.get(groupId);
    if (existing === undefined) {
      membersByGroup.set(groupId, [categoryId]);
    } else if (!existing.includes(categoryId)) {
      existing.push(categoryId);
    }
  });

  return membersByGroup;
};

export interface CategoryGroupQueryService {
  listCategoryGroups(): readonly CategoryGroupRecord[];
}

type CategoryGroupQueryRuntime = Pick<BrowserDbRuntime, 'exec'>;
type CategoryGroupQueryRuntimeProvider =
  | CategoryGroupQueryRuntime
  | (() => CategoryGroupQueryRuntime);

const resolveRuntime = (provider: CategoryGroupQueryRuntimeProvider): CategoryGroupQueryRuntime =>
  typeof provider === 'function' ? provider() : provider;

export const createCategoryGroupQueryService = (
  dbRuntime: CategoryGroupQueryRuntimeProvider,
): CategoryGroupQueryService => ({
  listCategoryGroups(): readonly CategoryGroupRecord[] {
    try {
      const runtime = resolveRuntime(dbRuntime);
      const presentTables = listPresentTables(runtime.exec(CATEGORY_GROUP_TABLES_SQL));
      if (!presentTables.has('category_group')) {
        return [];
      }

      const groups = mapCategoryGroups(runtime.exec(ALL_CATEGORY_GROUPS_SQL));
      if (groups.length === 0) {
        return [];
      }

      const membersByGroup = presentTables.has('category__category_group')
        ? mapCategoryGroupMembers(runtime.exec(CATEGORY_GROUP_MEMBERS_SQL))
        : new Map<number, number[]>();

      return groups.map((group) => ({
        categoryGroupId: group.categoryGroupId,
        name: group.name,
        categoryIds: Object.freeze([...(membersByGroup.get(group.categoryGroupId) ?? [])]),
      }));
    } catch (error) {
      throw toDbRuntimeError(
        error,
        'db_query_failed',
        'Failed to load category groups from the local SQLite database.',
      );
    }
  },
});

export const appCategoryGroupQueryService = createCategoryGroupQueryService(
  resolveAppBrowserDbRuntime,
);
