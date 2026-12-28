// CUL-3372 instance 2, end to end: a vet paper opened on a phone it was not captured on.
//
// The file system here answers `copy` later, as a phone's does (lib/lateFile.testutil.ts), and
// everything between it and SQLite is the real code. Two halves: a paper opened from now on is
// really on the phone, and one an earlier build recorded wrongly is read as not here, so it is
// fetched and saved again.

const mockFiles = new Set<string>();
jest.mock('expo-file-system', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { late } = require('./lateFile.testutil') as typeof import('./lateFile.testutil');
  const join = (parts: unknown[]) => parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = join(parts); }
    get exists() { return mockFiles.has(this.uri); }
    get size() { return this.exists ? 1024 : 0; }
    delete() { mockFiles.delete(this.uri); }
    copySync(dest: File) {
      if (!this.exists) throw new Error('no source');
      mockFiles.add(dest.uri);
    }
    copy(dest: File) { return late(() => this.copySync(dest)); }
    static async downloadFileAsync(_url: string, dest: File) { mockFiles.add(dest.uri); return dest; }
  }
  return {
    File,
    Directory: class { uri: string; constructor(...parts: unknown[]) { this.uri = join(parts); } create() {} },
    Paths: { document: { uri: 'file:///document' }, cache: { uri: 'file:///cache' } },
  };
});
jest.mock('./db', () => ({ getDb: jest.fn() }));
jest.mock('./supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn() } } }));
jest.mock('expo-image-manipulator', () => ({ manipulateAsync: jest.fn(), SaveFormat: { JPEG: 'jpeg' } }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

import { getDb } from './db';
import { BASE_SCHEMA_SQL } from './localSchema';
import { readLocalVetDocumentGroup } from './vetDocumentCapture';
import { cacheVetDocumentPage, readVetDocumentDetail } from './vetDocumentDetail';
import { readRecentlyDeletedVetDocuments, readVetLibrary } from './vetDocumentLibrary';

const HERE = 'file:///document/attachments/p1.jpg';
const NOW = new Date('2026-12-28T18:00:00.000Z');

let raw: InstanceType<typeof DatabaseSync>;
function paper(localUri: string, deletedAt: string | null = null): void {
  raw.prepare(
    `INSERT INTO vet_documents (id, pet_id, document_group_id, kind, source, local_uri, storage_path, mime_type,
                                page_index, deleted_at, created_at, updated_at, synced)
     VALUES ('p1', 'pet-1', 'g1', 'lab_result', 'camera', ?, 'pet-1/p1.jpg', 'image/jpeg', 0, ?, ?, ?, 1)`,
  ).run(localUri, deletedAt, NOW.toISOString(), NOW.toISOString());
}
const page = async () => (await readVetDocumentDetail('g1', NOW))!.pages[0];

beforeEach(() => {
  mockFiles.clear();
  raw = new DatabaseSync(':memory:');
  raw.exec(BASE_SCHEMA_SQL);
  (getDb as jest.Mock).mockReturnValue({
    getAllAsync: async (sql: string, args: unknown[] = []) => raw.prepare(sql).all(...args),
    runAsync: async (sql: string, args: unknown[] = []) => raw.prepare(sql).run(...args),
  });
});
afterEach(() => raw.close());

it('a paper opened for the first time is on this phone when its path is recorded', async () => {
  paper('');
  expect(await cacheVetDocumentPage(await page(), 'https://signed/p1')).toBe(HERE);
  expect(mockFiles.has(HERE)).toBe(true);
  expect((await page()).localUri).toBe(HERE);
  // The download's own copy is gone: one copy of a clinical record, not two.
  expect([...mockFiles]).toEqual([HERE]);
});

it('a paper an earlier build recorded without its file is fetched and saved again', async () => {
  paper(HERE); // the path is on the row; the file never landed
  const stale = await page();
  expect(stale.localUri).toBe('');
  await cacheVetDocumentPage(stale, 'https://signed/p1');
  expect((await page()).localUri).toBe(HERE);
  // The file is really there, which is also what lets a later rename or delete be pushed: the
  // document queue uploads the row's own path before it sends the row.
  expect(mockFiles.has(HERE)).toBe(true);
});

it.each([
  ['the library', async () => (await readVetLibrary('pet-1', NOW))[0].localUri],
  ['the copy to another pet', async () => (await readLocalVetDocumentGroup('g1'))[0].local_uri],
])('%s reads a missing file as not here, and a present one as it is', async (_n, read) => {
  paper(HERE);
  expect(await read()).toBe('');
  mockFiles.add(HERE);
  expect(await read()).toBe(HERE);
});

it('recently deleted reads a missing file as not here, and a present one as it is', async () => {
  paper(HERE, NOW.toISOString());
  const read = async () => (await readRecentlyDeletedVetDocuments('pet-1', NOW))[0].localUri;
  expect(await read()).toBe('');
  mockFiles.add(HERE);
  expect(await read()).toBe(HERE);
});

it('only a file:// path is judged: another scheme is left as recorded', async () => {
  paper('content://media/1');
  expect((await page()).localUri).toBe('content://media/1');
});
