import fs from 'fs';
import os from 'os';
import path from 'path';
import { config } from '../config';
import {
  getDatabase,
  getPreparedStatement,
  clearStatementCache,
  getStatementCacheStats,
  _resetDatabaseState,
} from '../lib/database';

const ORIGINAL_DATABASE_PATH = config.DATABASE_PATH;

describe('getPreparedStatement cache hit behavior', () => {
  let tmpDir: string;

  beforeEach(() => {
    _resetDatabaseState();
    clearStatementCache();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qlx-stmt-cache-test-'));
    (config as { DATABASE_PATH: string }).DATABASE_PATH = path.join(tmpDir, 'test.db');
  });

  afterEach(() => {
    _resetDatabaseState();
    clearStatementCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  afterAll(() => {
    _resetDatabaseState();
    (config as { DATABASE_PATH: string }).DATABASE_PATH = ORIGINAL_DATABASE_PATH;
  });

  test('fetching an INSERT twice from the cache inserts zero rows until the caller calls run()', () => {
    const db = getDatabase();
    db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');

    const insertSql = "INSERT INTO items (name) VALUES ('cached-item')";

    // First call: cache miss (prepares statement)
    const stmt1 = getPreparedStatement(insertSql);
    // Second call: cache hit (must NOT execute the statement)
    const stmt2 = getPreparedStatement(insertSql);

    expect(stmt2).toBe(stmt1);

    const countBeforeRun = (
      db.prepare('SELECT COUNT(*) as count FROM items').get() as { count: number }
    ).count;
    expect(countBeforeRun).toBe(0);

    // Caller executes the statement once
    stmt2.run();

    const countAfterRun = (
      db.prepare('SELECT COUNT(*) as count FROM items').get() as { count: number }
    ).count;
    expect(countAfterRun).toBe(1);

    const stats = getStatementCacheStats();
    expect(stats.misses).toBe(1);
    expect(stats.hits).toBe(1);
    expect(stats.size).toBe(1);
  });

  test('fetching a parameterised SELECT twice does not throw or execute on cache hit', () => {
    const db = getDatabase();
    db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
    db.prepare('INSERT INTO items (id, name) VALUES (?, ?)').run(42, 'answer');

    const selectSql = 'SELECT id, name FROM items WHERE id = ?';

    const stmt1 = getPreparedStatement(selectSql);
    const getSpy = jest.spyOn(stmt1, 'get');

    const stmt2 = getPreparedStatement(selectSql);
    expect(stmt2).toBe(stmt1);
    expect(getSpy).not.toHaveBeenCalled();

    const row = stmt2.get(42) as { id: number; name: string };
    expect(row).toEqual({ id: 42, name: 'answer' });
    expect(getSpy).toHaveBeenCalledTimes(1);

    const stats = getStatementCacheStats();
    expect(stats.misses).toBe(1);
    expect(stats.hits).toBe(1);
  });

  test('fetching a parameterless DELETE twice does not delete rows until the caller calls run()', () => {
    const db = getDatabase();
    db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
    db.prepare('INSERT INTO items (id, name) VALUES (?, ?)').run(1, 'keep-until-run');

    const deleteSql = 'DELETE FROM items';

    const stmt1 = getPreparedStatement(deleteSql);
    const stmt2 = getPreparedStatement(deleteSql);
    expect(stmt2).toBe(stmt1);

    const countBeforeRun = (
      db.prepare('SELECT COUNT(*) as count FROM items').get() as { count: number }
    ).count;
    expect(countBeforeRun).toBe(1);

    stmt2.run();

    const countAfterRun = (
      db.prepare('SELECT COUNT(*) as count FROM items').get() as { count: number }
    ).count;
    expect(countAfterRun).toBe(0);
  });
});
