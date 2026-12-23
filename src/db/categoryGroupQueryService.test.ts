// Verifies category-group query mapping and graceful fallback when group tables are absent.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QueryExecResult } from 'sql.js';

import {
  createBrowserDbRuntime,
  createCategoryGroupQueryService,
  DbRuntimeError,
  type BrowserDbRuntime,
} from './index';
import {
  createNodeSqlJsRuntimeLoader,
  loadTransferFixtureBytes,
} from '../shared/testUtils/dbIntegration';

const SCHEMA_SNAPSHOT_PATH = path.resolve(
  process.cwd(),
  'docs/reference/conspectus-live-schema.sql',
);

const createRuntimeFromSchemaSnapshot = async () => {
  const sqlJsRuntime = await createNodeSqlJsRuntimeLoader().load();
  const database = new sqlJsRuntime.Database();
  try {
    database.run(fs.readFileSync(SCHEMA_SNAPSHOT_PATH, 'utf8'));
    const runtime = createBrowserDbRuntime(createNodeSqlJsRuntimeLoader());
    await runtime.open(database.export());
    return runtime;
  } finally {
    database.close();
  }
};

describe('createCategoryGroupQueryService', () => {
  it('returns an empty list for minimal fixtures lacking category_group tables', async () => {
    const runtime = createBrowserDbRuntime(createNodeSqlJsRuntimeLoader());
    await runtime.open(loadTransferFixtureBytes());
    const service = createCategoryGroupQueryService(runtime);

    expect(service.listCategoryGroups()).toEqual([]);

    runtime.close();
  });

  it('loads configured category groups and assigned category IDs sorted by name', async () => {
    const runtime = await createRuntimeFromSchemaSnapshot();
    runtime.exec(`
      INSERT INTO category (category_id, name) VALUES
        (1, 'Lebensmittel'),
        (2, 'Drogerie'),
        (3, 'Miete');
      INSERT INTO category_group (category_group_id, group_name) VALUES
        (10, 'Wohnen'),
        (11, 'Alltag'),
        (12, 'Urlaub');
      INSERT INTO category__category_group (category_id, category_group_id) VALUES
        (1, 11),
        (2, 11),
        (3, 10);
    `);

    const service = createCategoryGroupQueryService(runtime);

    expect(service.listCategoryGroups()).toEqual([
      { categoryGroupId: 11, name: 'Alltag', categoryIds: [1, 2] },
      { categoryGroupId: 12, name: 'Urlaub', categoryIds: [] },
      { categoryGroupId: 10, name: 'Wohnen', categoryIds: [3] },
    ]);

    runtime.close();
  });

  it('handles databases that have category_group without category__category_group', () => {
    const runtime = {
      exec: (sql: string): readonly QueryExecResult[] => {
        if (sql.includes('sqlite_master')) {
          return [{ columns: ['name'], values: [['category_group']] }];
        }
        return [{ columns: ['category_group_id', 'group_name'], values: [[5, 'Fixkosten']] }];
      },
    } as Pick<BrowserDbRuntime, 'exec'>;

    const service = createCategoryGroupQueryService(runtime);
    expect(service.listCategoryGroups()).toEqual([
      { categoryGroupId: 5, name: 'Fixkosten', categoryIds: [] },
    ]);
  });

  it('wraps unexpected query errors in DbRuntimeError(db_query_failed)', () => {
    const service = createCategoryGroupQueryService({
      exec: (sql: string): readonly QueryExecResult[] => {
        if (sql.includes('sqlite_master')) {
          return [{ columns: ['name'], values: [['category_group']] }];
        }
        return [{ columns: ['wrong'], values: [[1]] }];
      },
    });

    expect(() => service.listCategoryGroups()).toThrowError(DbRuntimeError);
  });
});
