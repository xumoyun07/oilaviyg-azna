import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

const MAX_BOUND_PARAMETERS = 100;

function toSqlValue(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  return String(value);
}

function toPlainRow<T = Record<string, unknown>>(row: unknown): T {
  if (row && typeof row === 'object') {
    return Object.assign({}, row) as T;
  }
  return row as T;
}

function buildMeta(changes = 0, lastRowId = 0): D1Meta & Record<string, unknown> {
  return {
    duration: 0,
    size_after: 0,
    rows_read: 0,
    rows_written: changes,
    last_row_id: lastRowId,
    changed_db: changes > 0,
    changes,
  };
}

class MockD1PreparedStatement implements D1PreparedStatement {
  private readonly sqlite: DatabaseSync;
  private readonly sql: string;
  private readonly params: SQLInputValue[];

  constructor(sqlite: DatabaseSync, sql: string, params: SQLInputValue[] = []) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    if (values.length > MAX_BOUND_PARAMETERS) {
      // Mirrors Cloudflare D1: max 100 bound parameters per statement.
      throw new Error(
        `D1_ERROR: too many SQL variables (${values.length} > ${MAX_BOUND_PARAMETERS}): SQLITE_ERROR`,
      );
    }
    return new MockD1PreparedStatement(
      this.sqlite,
      this.sql,
      values.map(toSqlValue),
    );
  }

  async first<T = unknown>(colName: string): Promise<T | null>;
  async first<T = Record<string, unknown>>(): Promise<T | null>;
  async first<T = unknown>(colName?: string): Promise<T | null> {
    const stmt = this.sqlite.prepare(this.sql);
    const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    const plain = toPlainRow<Record<string, unknown>>(row);
    if (colName !== undefined) {
      return (plain[colName] ?? null) as T | null;
    }
    return plain as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.executeSync<T>();
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.executeSync<T>();
  }

  async raw<T = unknown[]>(options: {
    columnNames: true;
  }): Promise<[string[], ...T[]]>;
  async raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw<T = unknown[]>(options?: {
    columnNames?: boolean;
  }): Promise<[string[], ...T[]] | T[]> {
    const stmt = this.sqlite.prepare(this.sql);
    const colNames = stmt.columns().map((col) => col.name);
    stmt.setReturnArrays(true);
    const rows = stmt.all(...this.params) as T[];
    if (options?.columnNames) {
      return [colNames, ...rows];
    }
    return rows;
  }

  /** @internal */
  executeSync<T = Record<string, unknown>>(): D1Result<T> {
    const stmt = this.sqlite.prepare(this.sql);
    const hasColumns = stmt.columns().length > 0;
    if (hasColumns) {
      const rows = stmt.all(...this.params).map((row) => toPlainRow<T>(row));
      return {
        success: true,
        results: rows,
        meta: {
          ...buildMeta(0, 0),
          rows_read: rows.length,
        },
      };
    }

    const result = stmt.run(...this.params);
    const changes = Number(result.changes ?? 0);
    const lastRowId = Number(result.lastInsertRowid ?? 0);
    return {
      success: true,
      results: [],
      meta: buildMeta(changes, lastRowId),
    };
  }
}

export interface MockD1Options {
  migrationsDir?: string;
}

export function createMockD1(options: MockD1Options = {}): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  const migrationsDir =
    options.migrationsDir ?? path.resolve(process.cwd(), 'drizzle');

  if (fs.existsSync(migrationsDir)) {
    const sqlFiles = fs
      .readdirSync(migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .sort();

    for (const fileName of sqlFiles) {
      const migrationSql = fs.readFileSync(
        path.join(migrationsDir, fileName),
        'utf8',
      );
      if (migrationSql.trim().length > 0) {
        sqlite.exec(migrationSql);
      }
    }
  }

  const d1: D1Database = {
    prepare(query: string): D1PreparedStatement {
      return new MockD1PreparedStatement(sqlite, query);
    },

    async batch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      sqlite.exec('SAVEPOINT mock_d1_batch;');
      try {
        const results: D1Result<T>[] = [];
        for (const stmt of statements) {
          if (stmt instanceof MockD1PreparedStatement) {
            results.push(stmt.executeSync<T>());
          } else {
            results.push(await stmt.all<T>());
          }
        }
        sqlite.exec('RELEASE SAVEPOINT mock_d1_batch;');
        return results;
      } catch (err) {
        sqlite.exec(
          'ROLLBACK TO SAVEPOINT mock_d1_batch; RELEASE SAVEPOINT mock_d1_batch;',
        );
        throw err;
      }
    },

    async exec(query: string): Promise<D1ExecResult> {
      const started = performance.now();
      sqlite.exec(query);
      const duration = performance.now() - started;
      return {
        count: query
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean).length,
        duration,
      };
    },

    withSession(): D1DatabaseSession {
      return {
        prepare: (query: string) => d1.prepare(query),
        batch: <T = unknown>(statements: D1PreparedStatement[]) =>
          d1.batch<T>(statements),
        getBookmark: () => null,
      };
    },

    async dump(): Promise<ArrayBuffer> {
      throw new Error('dump() is not implemented in MockD1');
    },
  };

  return d1;
}
