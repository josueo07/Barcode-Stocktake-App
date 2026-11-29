import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createDatabase } from '../../src/db/client';
import { getLiveCounts } from '../../src/services/scan.service';

const MIGRATIONS = path.resolve(__dirname, '../../src/db/migrations');

/** A copy of the migrations folder that stops before `tag` (an older release of the app). */
function migrationsBefore(tag: string, dir: string): string {
  fs.cpSync(MIGRATIONS, dir, { recursive: true });
  const journalPath = path.join(dir, 'meta/_journal.json');
  const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
  const stop = journal.entries.findIndex((e: { tag: string }) => e.tag === tag);
  journal.entries = journal.entries.slice(0, stop);
  fs.writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

describe('Migración 0005 (áreas) sobre una base existente', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'areas-migration-'));
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('es aditiva: conserva conteos, escaneos y totales anteriores', () => {
    const file = path.join(tmp, 'dev-copy.db');
    const old = createDatabase(file);
    migrate(old.db, { migrationsFolder: migrationsBefore('0005_areas', path.join(tmp, 'old')) });
    old.sqlite.exec(`
      INSERT INTO users (username, display_name, role, pin_hash) VALUES ('ana', 'Ana', 'counter', 'x');
      INSERT INTO products (sku, barcode, name) VALUES ('A1', '111', 'Aspirina');
      INSERT INTO stocktake_sessions (name, status) VALUES ('Anual 2025', 'active');
      INSERT INTO session_expected_quantities (session_id, product_id, expected_qty, source)
        VALUES (1, 1, 10, 'manual');
      INSERT INTO scan_events (session_id, product_id, barcode, client_scan_id, user_id, quantity, scanned_at)
        VALUES (1, 1, '111', 'a', 1, 4, '2026-11-01T10:00:00Z'),
               (1, 1, '111', 'b', 1, 3, '2026-11-01T10:01:00Z');
      INSERT INTO scan_events (session_id, product_id, barcode, client_scan_id, user_id, quantity, late, scanned_at)
        VALUES (1, 1, '111', 'c', 1, 9, 1, '2026-11-02T10:00:00Z');
    `);
    old.sqlite.close();

    const current = createDatabase(file);
    migrate(current.db, { migrationsFolder: MIGRATIONS });
    // Re-running is a no-op.
    migrate(current.db, { migrationsFolder: MIGRATIONS });

    const scans = current.sqlite
      .prepare(
        'SELECT client_scan_id, user_id, area_id, area_round, excluded, review_reason FROM scan_events ORDER BY id',
      )
      .all();
    expect(scans).toEqual([
      {
        client_scan_id: 'a',
        user_id: 1,
        area_id: null,
        area_round: null,
        excluded: 0,
        review_reason: null,
      },
      {
        client_scan_id: 'b',
        user_id: 1,
        area_id: null,
        area_round: null,
        excluded: 0,
        review_reason: null,
      },
      {
        client_scan_id: 'c',
        user_id: 1,
        area_id: null,
        area_round: null,
        excluded: 0,
        review_reason: null,
      },
    ]);
    expect(getLiveCounts(current.db, 1)[0]).toMatchObject({ expectedQty: 10, countedQty: 7 });
    expect(current.sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(current.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
    current.sqlite.close();
  });
});
