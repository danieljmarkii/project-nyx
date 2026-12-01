import { groupFilesForVetPage, UNFILED_GROUP_TITLE } from './vetPageFiles';
import type { VetLibraryRow } from './vetDocumentLibrary';
import type { VisitListRow } from './vetVisits';

jest.mock('./db', () => ({ getDb: jest.fn() }));
jest.mock('./storage', () => ({ compressForUpload: jest.fn() }));

// The vet page's Files grouping (CUL-2928, CV-09.2), on the row-09 fixture: Nyx's visits
// Jul 16, Sep 16 and Nov 14 of 2026, with *Nyx - Invoice* filed under Sep 16.

const NOW = new Date(2026, 10, 30);

const doc = (id: string, title: string, vetVisitId: string | null): VetLibraryRow => ({
  id, groupId: id, kind: 'other', kindLabel: null, title, untitled: false, fileLabel: null,
  dateLabel: 'Sep 16', pageCount: 1, pageLabel: null, isPdf: false, storagePath: `p/${id}`, localUri: '',
  vetVisitId,
});

const visit = (id: string, visitedAt: string, title: string, over: Partial<VisitListRow> = {}): VisitListRow => ({
  id, petId: 'nyx', visitedAt, stamp: null, title, where: '', tags: [], channel: 'in_clinic', ...over,
});

// Newest first, as the page's read returns them.
const VISITS = [
  visit('v-nov', '2026-11-14', 'Recheck'),
  visit('v-sep', '2026-09-16', 'GI follow-up'),
  visit('v-jul', '2026-07-16', 'Ear infection'),
];

describe('groupFilesForVetPage', () => {
  it('files each document under the visit it came from, in the visits’ order, then the unfiled', () => {
    const groups = groupFilesForVetPage(
      [doc('d1', 'Vaccination certificate', null), doc('d2', 'Nyx - Invoice', 'v-sep'), doc('d3', 'Discharge sheet', 'v-jul')],
      VISITS,
      NOW,
    );
    expect(groups).toEqual([
      { visitId: 'v-sep', title: 'Sep 16 · GI follow-up', detail: 'Nyx - Invoice', count: 1 },
      { visitId: 'v-jul', title: 'Jul 16 · Ear infection', detail: 'Discharge sheet', count: 1 },
      { visitId: null, title: UNFILED_GROUP_TITLE, detail: 'Vaccination certificate', count: 1 },
    ]);
  });

  it('a visit with no documents has no group, and no documents means no groups', () => {
    expect(groupFilesForVetPage([doc('d2', 'Nyx - Invoice', 'v-sep')], VISITS, NOW).map((g) => g.visitId)).toEqual(['v-sep']);
    expect(groupFilesForVetPage([], VISITS, NOW)).toEqual([]);
  });

  it('names one or two documents and counts three or more', () => {
    const two = groupFilesForVetPage([doc('a', 'Invoice', 'v-sep'), doc('b', 'Bloodwork', 'v-sep')], VISITS, NOW);
    expect(two[0].detail).toBe('Invoice · Bloodwork');
    const three = groupFilesForVetPage(
      [doc('a', 'Invoice', 'v-sep'), doc('b', 'Bloodwork', 'v-sep'), doc('c', 'X-ray', 'v-sep')], VISITS, NOW,
    );
    expect(three[0]).toMatchObject({ detail: '3 documents', count: 3 });
  });

  it('never drops a document: one filed under a visit this list does not hold joins the unfiled group', () => {
    const docs = [doc('a', 'Invoice', 'v-gone'), doc('b', 'Bloodwork', 'v-sep'), doc('c', 'Letter', null)];
    const groups = groupFilesForVetPage(docs, VISITS, NOW);
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(docs.length);
    expect(groups[groups.length - 1]).toMatchObject({ visitId: null, detail: 'Invoice · Letter', count: 2 });
  });

  it('does not say the date twice for a visit with no reason typed, and names a call as a call', () => {
    const groups = groupFilesForVetPage(
      [doc('a', 'Invoice', 'v1'), doc('b', 'Email', 'v2')],
      [
        visit('v1', '2026-07-16', 'Visit on Jul 16'),
        visit('v2', '2026-06-02', 'Visit on Jun 2', { channel: 'phone', contactTitle: 'Call on Jun 2' }),
      ],
      NOW,
    );
    expect(groups.map((g) => g.title)).toEqual(['Visit on Jul 16', 'Call on Jun 2']);
  });

  it('stamps the year on a visit from another year', () => {
    const groups = groupFilesForVetPage([doc('a', 'Invoice', 'v0')], [visit('v0', '2025-12-19', 'Dental')], NOW);
    expect(groups[0].title).toBe('Dec 19, 2025 · Dental');
  });
});
