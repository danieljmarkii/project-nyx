import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { MoreHorizontal } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { Header, PhotoViewer, PrimaryButton } from '../../components/ui';
import { WhorlSpinner } from '../../components/brand/WhorlSpinner';
import { DocumentHero } from '../../components/vetfiles/DocumentHero';
import { DocumentMetaCard, type MetaRow } from '../../components/vetfiles/DocumentMetaCard';
import { DocumentMoreMenu } from '../../components/vetfiles/DocumentMoreMenu';
import { DocumentPdfViewer } from '../../components/vetfiles/DocumentPdfViewer';
import { EntryFilesList, type EntryFileRow } from '../../components/vetfiles/EntryFilesList';
import {
  NameDocumentSheet,
  DocumentKindSheet,
  DocumentNotesSheet,
  DocumentDateSheet,
  DocumentVisitSheet,
} from '../../components/vetfiles/VetDocumentMetaSheets';
import { usePetStore } from '../../store/petStore';
import { compressForUpload, getSignedUrls, stageForShare } from '../../lib/storage';
import { syncPendingVetDocuments } from '../../lib/sync';
import { VET_DOCUMENTS_BUCKET, type VetDocumentKind } from '../../lib/vetDocuments';
import {
  renameVetDocument,
  setVetDocumentKind,
  setVetDocumentNotes,
  setVetDocumentDate,
  linkVetDocumentVisit,
  softDeleteVetDocument,
  VET_DOCUMENT_SIGNED_URL_TTL_SEC,
  isSignatureStale,
} from '../../lib/vetDocumentLibrary';
import {
  readVetDocumentDetail,
  readVetVisitOptions,
  cacheVetDocumentPage,
  vetDocumentPageShareFacts,
  entryFiles,
  entryFileAt,
  entryFileDetail,
  type VetDocumentDetail,
  type VetDocumentPage,
  type VetVisitOption,
} from '../../lib/vetDocumentDetail';
import {
  buildVetDocumentRows,
  duplicateVetDocumentRowsForPet,
  insertVetDocumentRows,
  readLocalVetDocumentGroup,
  screenPickedFiles,
  rejectedPickMessage,
  alsoAddLabel,
  alsoAddedLabel,
  type AlsoAddTarget,
} from '../../lib/vetDocumentCapture';
import { destructiveConfirm } from '../../lib/haptics';
import { pickVetImages } from '../../lib/vetDocumentPickers';
import { ThemedText } from '../../components/ui/ThemedText';

// Vet Files — document detail (B-478 VF-4).
// §4.3 + mock E-img-r2 / E-pdf-r2.
//
// The last unbuilt Vet Files surface, and the one the feature is actually FOR:
// §4.3 calls sharing "the single most important affordance after viewing" — the
// ER moment, where a vet asks for the last bloodwork and the answer has to be two
// taps rather than an inbox excavation. So the floor is Share alone, and every
// secondary action lives behind ⋯ rather than competing with it: Rename and Delete,
// plus the two additive ones — "Add another page" (B-549, image documents only) and
// D13's "Also add to {other pet}" (B-547, multi-pet accounts only).
//
// Four things here are contracts rather than choices:
//
//  • **D7.** Linking a visit writes one column on this DOCUMENT and never touches
//    `vet_visits` — no INSERT, no re-date. The vet report's scope cascade keys its
//    first rung off `vet_visits.visited_at`, so a link that minted a visit would
//    silently move the window of every report the owner generates afterwards. The
//    write lives in linkVetDocumentVisit and is regression-tested against a real
//    database; this screen only calls it.
//  • **The visit row is conditional.** It renders only when the pet has ≥1 logged
//    visit (round-2 ruling). Visits still have no browse surface in this app, so an
//    empty picker would read as broken software rather than as an empty list.
//  • **Delete is soft, and the 30-day promise is real.** The ⋯ item says "Kept for
//    30 days"; the library's Recently deleted sheet is what makes that true. A hard
//    delete is not available anyway — `vet_documents` grants SELECT/INSERT/UPDATE
//    only, so removing a row IS an UPDATE setting deleted_at.
//  • **AC 12.** The first successful full-size open of a page caches its bytes
//    durably and adopts them as `local_uri`, so the document (and, as a side
//    effect, its library thumbnail) reads with no network from then on. Every
//    unreachable state on this screen is an honest sentence, never a spinner.
export default function VetDocumentDetailScreen() {
  const { id: groupId, page: pageParam, doc: docParam } = useLocalSearchParams<{ id: string; page?: string; doc?: string }>();
  // A visit summary line read from a PDF opens the PDF at its page (D2, CUL-3029). A one-shot
  // request, consumed in a ref (C-22): it opens the viewer once, never again on a reload.
  const pdfPageRequest = useRef<number | null>(pdfPageOf(pageParam));
  // The file the line came from (CUL-3072). An entry can hold two PDFs, and its page number is a
  // page of THAT file, so the entry moves to the file before any page opens. One-shot, like the
  // page: a reload never moves the owner back.
  const fileRequest = useRef<string | null>(docIdOf(docParam));
  const [pdfAtPage, setPdfAtPage] = useState<number | null>(null);
  const pets = usePetStore((s) => s.pets);
  const activePet = usePetStore((s) => s.activePet);

  const [detail, setDetail] = useState<VetDocumentDetail | null>(null);
  // The entry's files: each PDF one, each run of photo pages one (CUL-3075).
  const files = useMemo(() => (detail ? entryFiles(detail.pages) : []), [detail]);
  const [loading, setLoading] = useState(true);
  const [visits, setVisits] = useState<VetVisitOption[]>([]);

  // path → signed URL, for pages with no local copy. Held for this mount only and
  // never persisted (§6.2); re-signed on focus, which is what keeps the 15-minute
  // TTL from stranding a long-open screen on dead tokens.
  const [signed, setSigned] = useState<Map<string, string>>(new Map());
  const [signing, setSigning] = useState(false);
  const signedRef = useRef<Map<string, string>>(new Map());
  // path → epoch ms the URL was minted, so signatures expire instead of being held
  // for the life of the mount (VF-6).
  const signedAtRef = useRef<Map<string, number>>(new Map());

  const [page, setPage] = useState(0);
  // The index the viewer OPENS on, captured at open and held still while it is up.
  // Kept separate from `page` on purpose: `page` follows the owner's swipes, and
  // feeding a live index back into PhotoViewer's `initialIndex` makes its open
  // effect scroll back to it mid-gesture (see that component's note).
  const [viewerStart, setViewerStart] = useState(0);
  const [imageViewer, setImageViewer] = useState(false);
  const [pdfViewer, setPdfViewer] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheet, setSheet] = useState<'name' | 'kind' | 'notes' | 'date' | 'visit' | null>(null);
  const [saving, setSaving] = useState(false);

  // B-547 / B-549 — the two additive ⋯-menu actions. `capturing` guards a copy or a
  // page-append write in flight; it is separate from `saving` (which drives the
  // Share button's spinner and the edit sheets) because these run behind the menu
  // and behind an OS picker, not behind the primary CTA. `alsoAdded` flips a per-pet
  // copy line to its confirmed state so a second tap can't file a third copy. Both
  // are per-mount, i.e. per-document, which is the correct scope: this route is one
  // document, and expo-router mounts a fresh screen per groupId.
  const [capturing, setCapturing] = useState(false);
  const [alsoAdded, setAlsoAdded] = useState<Set<string>>(() => new Set());

  // A page whose bytes are being cached right now, so a fast second open doesn't
  // start a duplicate download of the same object.
  const cachingRef = useRef<Set<string>>(new Set());

  // Local copy always wins over a signed URL: it is faster, and it is the only copy
  // that survives a dead signal in an exam room (AC 12).
  const uriFor = useCallback(
    (p: VetDocumentPage | undefined): string | null =>
      p ? (p.localUri ? p.localUri : signed.get(p.storagePath) ?? null) : null,
    [signed],
  );

  const resolveSignedUrls = useCallback(async (doc: VetDocumentDetail) => {
    const missing = Array.from(
      new Set(doc.pages.filter((p) => !p.localUri).map((p) => p.storagePath)),
    // Age-based, not presence-based — see isSignatureStale. This screen can sit
    // open on a document for a long time (that is what it is for), so it was the
    // more exposed of the two callers to the never-evicted ref.
    ).filter((p) => isSignatureStale(signedRef.current, signedAtRef.current, p));
    if (missing.length === 0) return;
    setSigning(true);
    try {
      const resolved = await getSignedUrls(
        VET_DOCUMENTS_BUCKET,
        missing,
        VET_DOCUMENT_SIGNED_URL_TTL_SEC,
      );
      // Merge onto the ref re-read after the await, so a concurrent resolve's
      // writes aren't clobbered.
      const next = new Map(signedRef.current);
      const nextAt = new Map(signedAtRef.current);
      const mintedAt = Date.now();
      resolved.forEach((url, path) => { next.set(path, url); nextAt.set(path, mintedAt); });
      signedRef.current = next;
      signedAtRef.current = nextAt;
      setSigned(next);
    } finally {
      setSigning(false);
    }
  }, []);

  const load = useCallback(async (): Promise<VetDocumentDetail | null> => {
    if (!groupId) { setLoading(false); return null; }
    try {
      const doc = await readVetDocumentDetail(groupId);
      setDetail(doc);
      if (!doc) return null;
      // Clamp: a page may have gone away between mounts (a soft delete synced in
      // from another device), and a stale index would render an empty hero.
      setPage((prev) => Math.min(prev, Math.max(0, doc.pages.length - 1)));
      // The visit list is read here rather than lazily in the sheet because its
      // LENGTH decides whether the row renders at all — see the header.
      setVisits(await readVetVisitOptions(doc.petId));
      // Fire-and-forget: the document's own text is fully legible without them.
      resolveSignedUrls(doc);
      return doc;
    } catch (e) {
      // No silent failures in a data path (house rule). This read is local-first,
      // so a failure here is a device problem, not a network one.
      console.warn('[vet-files] detail read failed:', e);
      setDetail(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, [groupId, resolveSignedUrls]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // ── AC 12 — cache on first successful full-size open ────────────────────────
  //
  // Fired when the owner actually opens a page, not when the list renders its
  // thumbnail: a document the owner opened is the one they will want again in a
  // room with no signal, and downloading full-size bytes for every row of a
  // scrolled library would be a data bill nobody asked for.
  async function cacheOpenedPage(index: number) {
    const p = detail?.pages[index];
    if (!p || p.localUri || cachingRef.current.has(p.id)) return;
    const url = signed.get(p.storagePath);
    if (!url) return;
    cachingRef.current.add(p.id);
    try {
      const durable = await cacheVetDocumentPage(p, url);
      // Re-read the row rather than patching state by hand, so `local_uri` and
      // what is rendered can't disagree.
      if (durable) await load();
    } finally {
      cachingRef.current.delete(p.id);
    }
  }

  // Opens the file holding page `index`, at that page (CUL-3075). The index is explicit, never
  // "the page on screen": a row in Files in this entry hands its own file's index, and the
  // viewer must open what the owner tapped, not what was on screen a moment before. Every
  // choice reads THAT page's type, never the cover's: in a photo-then-PDF entry the PDF opens
  // in the PDF viewer, and the photo viewer is handed only the run of photos it belongs to.
  function openViewerAt(index: number) {
    if (!detail) return;
    const p = detail.pages[index];
    if (!p) return;
    // The owner chose ANOTHER file: a summary line's landing request is spent (pm-feature-review
    // B1). Left armed, a landing on a file still waiting for its address pulls the screen back to
    // it on every page change, so offline the owner could never put another file on screen or
    // send the one already on the phone, and the request would open its viewer by itself later.
    // A tap on the requested file itself keeps it, so the page the line cited still opens once
    // the file's address arrives (pass 2).
    if (fileRequest.current !== null && fileRequest.current !== p.id) {
      fileRequest.current = null;
      pdfPageRequest.current = null;
    }
    setPage(index);
    // Not reachable yet (no bytes, no signed URL): the file is on screen, and its hero says
    // why it cannot open. Opening a viewer here would hand the owner a blank one.
    if (!uriFor(p)) return;
    if (p.isPdf) {
      setPdfViewer(true);
    } else {
      setViewerStart(index - (entryFileAt(files, index)?.start ?? 0));
      setImageViewer(true);
    }
    // The open succeeded as far as this screen can tell (there is a URI); caching runs
    // alongside the viewer rather than in front of it, so the owner never waits on a
    // background copy.
    cacheOpenedPage(index);
  }

  function openViewer() {
    openViewerAt(page);
  }

  // ── Edits ───────────────────────────────────────────────────────────────────
  //
  // One shape for all five: write, close, reload, push. The push is
  // fire-and-forget — it is the backup, not the save, and the offline queue retries.
  async function commit(write: () => Promise<void>) {
    setSaving(true);
    try {
      await write();
      setSheet(null);
      await load();
      syncPendingVetDocuments().catch((e) => console.warn('[vet-files] document push failed:', e));
    } catch (e) {
      console.warn('[vet-files] detail edit failed:', e);
      Alert.alert('That didn’t save', 'Something went wrong saving that change. Give it another try.');
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete() {
    setMenuOpen(false);
    Alert.alert(
      'Delete this document?',
      'It stays in Recently deleted for 30 days, so you can put it back from the library.',
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            if (!groupId) return;
            destructiveConfirm();
            try {
              await softDeleteVetDocument(groupId);
              syncPendingVetDocuments().catch((e) => console.warn('[vet-files] document push failed:', e));
              // Back to the library, where the undo lives — leaving the owner on
              // the detail screen of a document they just deleted would be a
              // moment with nothing true left on it.
              if (router.canGoBack()) router.back();
              else router.replace('/vet-files');
            } catch (e) {
              console.warn('[vet-files] soft delete failed:', e);
              Alert.alert('That didn’t delete', 'Something went wrong. Give it another try.');
            }
          },
        },
      ],
    );
  }

  // ── Add another page (B-549, §4.4) ──────────────────────────────────────────
  //
  // The detail-screen home for the append machinery that previously existed only on
  // the saved moment: a discharge sheet whose page 4 was missed at capture is
  // recovered by adding to the existing group, never by delete-and-recapture. Offered
  // only while a PHOTO is on screen (CUL-3075): a PDF is one file of its own (§4.4), so
  // the ⋯ item is absent while a PDF is on screen. The page joins the photo it was added to
  // where it can, and is otherwise named apart from it (CUL-3084, PM rulings A then c). No
  // other page is rewritten to make room: see joinPageIndex below.
  //
  // Camera only, matching the saved-moment append and the "snap the page you missed"
  // moment this exists for. The menu stays OPEN across the picker for the same iOS
  // reason the library's capture flow does (expo-image-picker presents from the
  // topmost view controller, stable while this Modal is up and ambiguous mid-dismiss);
  // it closes once the picker returns, before the write.
  async function handleAddPage() {
    if (!detail || !detail.pages[page] || detail.pages[page].isPdf || capturing) return;
    setCapturing(true);
    try {
      const picked = await pickVetImages('camera');
      setMenuOpen(false);
      if (picked.length === 0) return;
      const screened = screenPickedFiles(picked);
      if (screened.accepted.length === 0) {
        const skipped = rejectedPickMessage(screened);
        if (skipped) Alert.alert('Nothing to add', skipped);
        return;
      }
      const joinAt = joinPageIndex(detail.pages, entryFileAt(files, page));
      const built = joinedRows(buildVetDocumentRows({
        petId: detail.petId,
        source: 'camera',
        pages: screened.accepted,
        // The existing group, its date, and the next free page index: a new page
        // joins the document, it never starts a second one or re-dates the first.
        groupId: detail.groupId,
        documentDate: detail.documentDate,
        startPageIndex: joinAt.pageIndex,
        // Carry the group's per-document facts so the appended page agrees with its
        // siblings. Unlike the saved-moment append (always pre-metadata), this runs
        // after the owner may have set them — `detail.title` is a RENDERED default
        // when untitled, so pass NULL in that case to keep the cover's untitled state
        // and the Name pill (code-reviewer).
        kind: detail.kind,
        title: detail.untitled ? null : detail.title,
        notes: detail.notes,
        // CUL-3095 — the entry's visit link, or the page is in the entry and missing
        // from the visit's summary and file list. Dropped at insert if the visit is no
        // longer live for this pet.
        vetVisitId: detail.vetVisitId,
      }), joinAt.after);
      await insertVetDocumentRows(built);
      const doc = await load();
      // The new page is put on screen, so the owner sees where it went.
      const at = doc ? doc.pages.findIndex((p) => p.id === built[0]?.id) : -1;
      if (at >= 0) setPage(at);
      syncPendingVetDocuments().catch((e) => console.warn('[vet-files] document push failed:', e));
    } catch (e) {
      console.warn('[vet-files] add page failed:', e);
      Alert.alert('That page didn’t save', 'Something went wrong adding that page. Give it another try.');
    } finally {
      setCapturing(false);
    }
  }

  // ── Also add to another pet (B-547 / D13) ───────────────────────────────────
  //
  // D13's copy-to-another-pet, on the detail ⋯ menu where the spec says it belongs
  // (the saved moment shipped the other half). Reads the FULL local rows — the
  // library and detail read models drop columns the copy needs (source,
  // file_size_bytes, notes…) — and hands them to duplicateVetDocumentRowsForPet,
  // which files a genuinely independent copy: new ids, new object keys under the
  // other pet's prefix, its own local file, and no inherited visit link. The copy
  // reflects the document's CURRENT state (a rename or a kind set here travels),
  // because it reads live rows rather than the untitled capture rows the saved
  // moment copies.
  //
  // The menu deliberately stays open so the tapped line flips to "✓ Added…" in
  // place, and the guard on `alsoAdded` stops a second tap filing a third copy.
  async function handleAlsoAdd(otherPetId: string) {
    if (!detail || capturing || alsoAdded.has(otherPetId)) return;
    setCapturing(true);
    try {
      // Every page needs durable local bytes BEFORE the copy. A copy inherits its
      // source's local_uri, and for a page with none ('') duplicateVetDocumentRowsForPet
      // correctly leaves the copy's local_uri '' too — but then needsObjectUpload is
      // false, so sync never uploads an object to the copy's fresh key, and the row
      // lands under the other pet pointing at bytes that do not exist: a permanently
      // blank clinical document, silently. That happens exactly when the source was
      // hydrated on this device and never opened (its bytes live only in Storage). So
      // cache any un-cached page first, from the signed URLs the screen already
      // resolved — the same download the share path does for one page, here for all
      // (rls-privacy-reviewer, B-547).
      for (const p of detail.pages) {
        if (p.localUri) continue;
        const url = signed.get(p.storagePath);
        if (url) await cacheVetDocumentPage(p, url);
      }
      const rows = await readLocalVetDocumentGroup(detail.groupId);
      // Gone between opening the menu and tapping (deleted here, or a soft delete
      // synced in from another device): nothing to copy, and copying a tombstone
      // would file a pre-deleted document under the other pet.
      if (rows.length === 0) return;
      // A page still has no local bytes (offline, or its signature hadn't resolved):
      // decline rather than file a copy that renders blank on every device. Same
      // register as the share path's "needs a connection" — a document is safe on
      // your account, it just can't be copied until this phone has fetched it once.
      if (rows.some((r) => !r.local_uri)) {
        Alert.alert(
          'Needs a connection',
          'This document is saved to your account. Open it once with a signal, then you can add it to another pet.',
        );
        return;
      }
      const copies = duplicateVetDocumentRowsForPet(rows, { petId: otherPetId });
      await insertVetDocumentRows(copies);
      setAlsoAdded((prev) => new Set(prev).add(otherPetId));
      // Re-read so a page cached above shows its adopted local copy immediately.
      await load();
      syncPendingVetDocuments().catch((e) => console.warn('[vet-files] document push failed:', e));
    } catch (e) {
      console.warn('[vet-files] duplicate to pet failed:', e);
      Alert.alert('That copy didn’t save', 'Something went wrong filing the copy. Give it another try.');
    } finally {
      setCapturing(false);
    }
  }

  // ── Share (§4.3 — the ER moment) ────────────────────────────────────────────
  //
  // Shares the CURRENT page's file, one page at a time (aggregate "everything as
  // one PDF" is parked, §11). The local copy is preferred and the signed URL is
  // the fallback — a signed URL cannot be handed to the share sheet as a file, so
  // a page with no local copy is cached first and then shared. That download is
  // the one place on this screen the owner genuinely waits, and it is in service
  // of an action they just asked for.
  async function handleShare() {
    if (!detail) return;
    const p = detail.pages[page];
    // The file on screen, not the cover: a PDF after a photo is still a PDF (CUL-3076).
    const facts = vetDocumentPageShareFacts(documentPet?.name ?? '', detail, page);
    if (!p || !facts) return;
    setSaving(true);
    try {
      if (!(await Sharing.isAvailableAsync())) {
        // Word-for-word the vet report's alert (app/report.tsx) — see the note
        // there; one device limitation, one sentence (VF-6 voice pass).
        Alert.alert('Sharing isn’t available', 'This device can’t open a share sheet.');
        return;
      }
      let uri = p.localUri;
      if (!uri) {
        const url = signed.get(p.storagePath);
        const cached = url ? await cacheVetDocumentPage(p, url) : null;
        if (!cached) {
          Alert.alert(
            'Needs a connection',
            'This document is saved to your account. Open it once with a signal and it stays on this phone.',
          );
          return;
        }
        uri = cached;
        await load();
      }
      // STRIP BEFORE IT LEAVES THE APP. `local_uri` on a device-captured document is
      // the picker's ORIGINAL asset — the EXIF/GPS strip lives inside
      // prepareVetDocumentUpload, which is on the path to Storage and nowhere else.
      // So until this, the one action that hands a photo to a third party was the
      // one path that skipped the strip, and a photo of a discharge sheet taken in
      // the owner's kitchen carried their home coordinates to the vet. The screen's
      // sibling comment claimed "GPS never travels"; it was true of the bucket and
      // false of the share sheet (B-478 VF-6, found by rls-privacy-reviewer).
      //
      // Best-effort by the same rule as the staging copy below: on a re-encode
      // failure we fall back to the raw file rather than blocking the ER moment this
      // screen exists for. That is the opposite of the upload path's rule (which
      // THROWS rather than send an original) and the asymmetry is deliberate — a
      // silent permanent copy in a bucket is a different risk from one file the owner
      // is deliberately handing to a clinician in front of them.
      let sendUri = uri;
      if (!facts.isPdf) {
        try {
          sendUri = await compressForUpload(uri);
        } catch (e) {
          console.warn('[vet-files] share re-encode failed, sending the original:', e);
        }
      }
      // The share sheet hands over the file AT ITS PATH, and our paths are UUIDs —
      // so the copy is what decides whether the vet receives "Pixel-Senior-panel-
      // 2026-07-14.pdf" or "a3f9c1e2-….pdf". Best-effort: a failed copy shares the
      // raw file rather than blocking the moment this screen exists for.
      // `documentPet?.name ?? ''`, NOT `petName`. The two fallbacks are different
      // kinds of thing and only one of them belongs in a filename: "your pet" is
      // PROSE, correct in the dialog title below, and it slugs to "your-pet-lab-
      // result-2026-07-14.pdf" — a file the vet keeps, named after a sentence.
      // Passing '' lets slug() use its own 'pet' fallback, which is what it is for.
      // The header above already degrades this way (plain "Vet Files" rather than
      // "your pet’s Vet Files"); the filename had been left behind.
      // (pm-feature-review on B-550.)
      const shareUri = stageForShare(sendUri, facts.filename);
      await Sharing.shareAsync(shareUri, {
        mimeType: facts.mimeType,
        UTI: facts.uti,
        dialogTitle: `Send ${petName}’s document`,
      });
    } catch (e) {
      console.warn('[vet-files] share failed:', e);
      Alert.alert('That didn’t send', 'Something went wrong opening the share sheet. Give it another try.');
    } finally {
      setSaving(false);
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  // The name of the pet this DOCUMENT belongs to, not whichever pet happens to be
  // active. They are the same in the normal flow (the library is per-active-pet),
  // but a deep link or a pet switch mid-session would otherwise put the wrong name
  // on the file the vet receives — and a mis-attributed clinical record is exactly
  // the failure the D13 copy rule exists to prevent elsewhere.
  // NO `activePet` RUNG — deliberately. `usePetStore.pets` holds only non-archived
  // pets, so archiving pet A while its document is on the stack (or deep-linking to
  // it afterwards) makes this `find` miss. An `?? activePet?.name` fallback then
  // names whichever pet is CURRENTLY active, and the vet receives
  // "Juniper-lab-result-2026-07-14.pdf" containing Pixel's bloodwork. That is the
  // exact mis-attribution this lookup exists to prevent, so the miss falls straight
  // through to the anonymous fallback: an unnamed file is recoverable, a confidently
  // wrong name is not. (VF-6, found by rls-privacy-reviewer.)
  const documentPet = pets.find((p) => p.id === detail?.petId) ?? null;
  const petName = documentPet?.name ?? 'your pet';

  // B-550 — this screen used to name the pet NOWHERE. The header read "Vet Files",
  // the body read "Document — Jul 14", and the only place Pixel appeared was inside
  // the filename of a file that had already left the app. So Sam could hand an ER
  // vet a phone showing a two-cat household's document with nothing on screen
  // saying whose it is — on the one surface where getting that wrong means a vet
  // reads the wrong patient's bloodwork.
  //
  // The header is the right home for it: §4.1 already makes the pet's name the
  // library header's job ("the only filing cue a multi-pet household gets"), and
  // this bar sits OUTSIDE the ScrollView, so it is still on screen when the phone
  // is turned around over a scrolled document.
  //
  // Falls back to the bare title rather than "your pet’s Vet Files" when the pet
  // cannot be resolved (an archived pet, a cold deep link) — same rule as the
  // filename above it: silence beats a confident guess, and the awkward possessive
  // would read as a bug besides.
  const headerTitle = documentPet ? `${documentPet.name}’s Vet Files` : 'Vet Files';

  const linkedVisit = detail?.vetVisitId
    ? visits.find((v) => v.id === detail.vetVisitId) ?? null
    : null;

  // D13 targets — one per OTHER pet in the household; empty in a single-pet account,
  // where the ⋯ menu shows only Rename/Delete (plus Add another page for an image).
  // Excludes the document's OWN pet (detail.petId), never merely the active pet — a
  // deep link or a mid-session pet switch must not offer "also add" to the pet the
  // document already belongs to, nor mis-target the copy.
  const alsoAddTargets: AlsoAddTarget[] = detail
    ? pets
        .filter((p) => p.id !== detail.petId)
        .map((p) => ({
          petId: p.id,
          label: alsoAdded.has(p.id) ? alsoAddedLabel(p.name) : alsoAddLabel(p.name),
          done: alsoAdded.has(p.id),
        }))
    : [];

  const metaRows: MetaRow[] = detail
    ? [
        {
          key: 'kind',
          label: 'Type',
          value: detail.kindLabel,
          placeholder: 'Add a type',
          chip: true,
          onPress: () => setSheet('kind'),
        },
        {
          key: 'date',
          // The mock says "Doc date"; this ships as "Date" (VF-6 voice pass,
          // flagged for a Designer word). "Doc" reads as *doctor* in a vet app —
          // and the row directly below it is "Vet visit", so the two adjacent
          // labels can both scan as "when was the appointment", which is precisely
          // the distinction this row exists to hold. The editor sheet already
          // carries the disambiguation ("Not when you saved it — the date printed
          // on the paper"), so the shorter label loses nothing and it fits the
          // card's fixed 78pt label column, which "Document date" would not.
          label: 'Date',
          value: detail.dateLabel || null,
          placeholder: 'Add the date',
          onPress: () => setSheet('date'),
        },
        // Conditional by construction: no visits on record ⇒ the row is simply
        // absent (mock E-img-r2, "no dead ends").
        ...(visits.length > 0
          ? [{
              key: 'visit',
              label: 'Vet visit',
              value: linkedVisit?.label ?? null,
              placeholder: 'Link a visit',
              link: true,
              onPress: () => setSheet('visit'),
            } as MetaRow]
          : []),
        {
          key: 'notes',
          label: 'Notes',
          value: detail.notes,
          placeholder: 'Add a note',
          onPress: () => setSheet('notes'),
        },
      ]
    : [];

  const coverUri = uriFor(detail?.pages[page]);
  const shownPage = detail?.pages[page];
  // The file on screen (CUL-3075): a PDF, or the run of photo pages the hero's dots and the photo
  // viewer page through. A PDF is never handed to the photo viewer.
  const shownFile = entryFileAt(files, page);
  const shownRun = shownFile && !shownFile.isPdf && detail
    ? detail.pages.slice(shownFile.start, shownFile.start + shownFile.count)
    : [];
  // Files in this entry renders only when there is something to choose (R4b); a one-file entry
  // is unchanged, its filename under the title.
  const listed = files.length > 1;
  // The file on screen names itself: the second file of an entry is not the first (CUL-3076).
  // With the list showing, every file's own name is on its row instead (R4a, frame B).
  const shownFilename = listed ? null : shownPage?.sourceFilename ?? null;
  const fileRows: EntryFileRow[] = listed && detail
    ? files.map((file) => {
        const first = detail.pages[file.start];
        return {
          file,
          detail: entryFileDetail(first),
          reachable: uriFor(first) != null,
          pending: signing,
        };
      })
    : [];

  useEffect(() => {
    if (!detail) return;
    // The file is checked on EVERY pass until the page opens, never once (adversarial pass 1):
    // a reload while the page waits for its address (a file removed on another device) shifts or
    // clamps `page`, and a page number applied to whatever file sits there by then is the wrong
    // paper. So the request names its file until the viewer opens on that file.
    const want = fileRequest.current;
    if (want !== null) {
      const index = detail.pages.findIndex((p) => p.id === want);
      if (index < 0) {
        // The file is gone from the entry. The entry still opens, on the file `page` holds, but
        // the page belonged to the gone file: opening another file at that number would show the
        // owner the wrong paper as if it were the source.
        fileRequest.current = null;
        pdfPageRequest.current = null;
        return;
      }
      if (index !== page) {
        setPage(index);
        // The page opens on a later pass, once the cover is this file's.
        return;
      }
    }
    const at = pdfPageRequest.current;
    if (at === null || !detail.pages[page]?.isPdf) {
      // Nothing more to open here (no page, or a file that is not a PDF): the request is spent,
      // so a later swipe is never pulled back to it.
      fileRequest.current = null;
      pdfPageRequest.current = null;
      return;
    }
    // Waits for this file's address; the file is checked again when it comes.
    if (!coverUri) return;
    fileRequest.current = null;
    pdfPageRequest.current = null;
    setPdfAtPage(at);
    setPdfViewer(true);
  }, [detail, coverUri, page]);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <Header
        leading="back"
        // canGoBack-guarded: this route is reachable by direct link, and a cold
        // deep-link has nothing to pop.
        onLeadingPress={() => (router.canGoBack() ? router.back() : router.replace('/vet-files'))}
        title={headerTitle}
        right={
          detail ? (
            <TouchableOpacity
              onPress={() => setMenuOpen(true)}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel="More actions for this document"
            >
              <MoreHorizontal size={22} color={theme.colorTextSecondary} strokeWidth={2} />
            </TouchableOpacity>
          ) : undefined
        }
      />

      {loading ? (
        <View style={styles.centre}>
          <WhorlSpinner size="md" ground="day" />
        </View>
      ) : !detail ? (
        // The document is gone — deleted here, or deleted on another device and
        // hydrated in while this screen was open. Said plainly rather than shown as
        // an error: nothing went wrong, the document just isn't here any more.
        <View style={styles.centre}>
          <ThemedText style={styles.goneTitle}>This document isn’t here any more</ThemedText>
          <ThemedText style={styles.goneBody}>
            It may have been deleted. Deleted documents stay in Recently deleted for 30 days.
          </ThemedText>
          <TouchableOpacity
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/vet-files'))}
            accessibilityRole="button"
          >
            <ThemedText style={styles.goneLink}>Back to Vet Files</ThemedText>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
            <DocumentHero
              uri={coverUri}
              // The file on screen, never the cover: a PDF after a photo is drawn as a PDF and
              // opens in the PDF viewer (CUL-3075).
              isPdf={shownPage?.isPdf ?? false}
              // The dots page the photo run on screen; a PDF has none (D5).
              pageCount={shownRun.length}
              pageIndex={shownFile ? page - shownFile.start : 0}
              loading={signing}
              onOpen={openViewer}
            />

            <View style={styles.titleBlock}>
              <ThemedText style={[styles.title, detail.untitled && styles.titleUntitled]}>
                {detail.title}
              </ThemedText>
              {/* B-546 — the name the file arrived with. Shown here whatever the
                  title is (the library row drops it once a name exists; this screen
                  does not — see VetDocumentPage.sourceFilename), and shown as
                  provenance rather than as a heading: it is the answer to "is this
                  the right PDF" in the seconds before Send. Middle-truncated so the
                  extension and the distinguishing stem both survive. */}
              {shownFilename ? (
                <ThemedText style={styles.file} numberOfLines={1} ellipsizeMode="middle">
                  {shownFilename}
                </ThemedText>
              ) : null}
            </View>

            {listed ? (
              <EntryFilesList rows={fileRows} onScreen={shownFile?.start ?? 0} onOpen={openViewerAt} />
            ) : null}

            <DocumentMetaCard rows={metaRows} />
          </ScrollView>

          {/* Share owns the floor alone (mock E-img-r2). The label names the
              OBJECT rather than the recipient, and on a multi-page document it
              names the page — because that is what actually leaves the app.
              Two problems, one string (VF-6):

              • The silent-page bug. handleShare sends detail.pages[page] only,
                and a bare "Share" over a 3-page discharge sheet let an owner
                believe they had handed the vet the document when they had handed
                over its cover. They found out from the "-p1" in the filename,
                after the vet had the file. Aggregate share is parked (§11), so
                the honest move is to say which page is going.
              • The label reconciliation §9 asks for. The vet report says "Send
                to vet" because it has exactly one audience by construction. A
                stored document does not — this feature's own empty state names
                boarding and groomers, and §2 ranks vaccination certificates as
                the highest-frequency need — so naming the vet would misdescribe
                the most common use. Naming the object keeps both surfaces on one
                verb without inventing a recipient the app cannot know.

              Deviates from the mock's bare "Share"; flagged for a Designer word. */}
          <View style={styles.actions}>
            <PrimaryButton
              label={
                detail.pages.length > 1
                  // "of N" is the load-bearing half — "Send page 1" still lets an
                  // owner assume page 1 is all there is.
                  ? `Send page ${page + 1} of ${detail.pages.length}`
                  : 'Send this document'
              }
              onPress={handleShare}
              loading={saving}
            />
          </View>
        </>
      )}

      {detail && (
        <>
          <PhotoViewer
            visible={imageViewer}
            // The photo run on screen only (CUL-3075): a PDF page here would be a black slide.
            uris={shownRun.map((p) => uriFor(p))}
            initialIndex={viewerStart}
            // B-590 — the pet rides into the lightbox the same way it rides into the
            // PDF viewer's bar just below: an image document is the primary capture
            // class (§1/§2), so this chrome-less black surface was the higher-volume
            // handover surface with no name on it. Same resolve-or-stay-silent rule
            // as the header and the PDF title — a confident wrong name is worse than
            // none on the surface a vet reads a patient's record off.
            caption={documentPet ? `${documentPet.name} · ${detail.title}` : detail.title}
            // Matches the hero's sentence rather than the shared default's "Photo
            // unavailable": this is a clinical document, and AC 12 wants the cause
            // named, not the symptom.
            unavailableLabel="Needs a connection to show this page"
            // A swipe inside the viewer is what the hero's dots, the Share action
            // and the AC-12 cache all follow — a page the owner never looked at is
            // not a page worth downloading in full.
            // The viewer's index is within the run; the screen's is within the entry.
            onPageChange={(index) => {
              const at = (shownFile?.start ?? 0) + index;
              setPage(at);
              cacheOpenedPage(at);
            }}
            onClose={() => setImageViewer(false)}
          />

          <DocumentPdfViewer
            visible={pdfViewer}
            // The PDF open fragment: the platform viewer starts at the page a summary line names.
            uri={coverUri && pdfAtPage ? `${coverUri}#page=${pdfAtPage}` : coverUri}
            // B-550 continued. The header fix above is invisible from inside this
            // Modal, and this IS the handover surface for the PDF case — a lab
            // result full-screen is the thing actually turned around to face a vet.
            // So the pet rides in the bar's title too, same resolve-or-stay-silent
            // rule as the header.
            title={documentPet ? `${documentPet.name} · ${detail.title}` : detail.title}
            onClose={() => {
              setPdfViewer(false);
              setPdfAtPage(null);
            }}
          />

          <DocumentMoreMenu
            visible={menuOpen}
            onClose={() => setMenuOpen(false)}
            // B-549 — image documents only (a PDF group is one page per PDF, §4.4).
            // Read off the file on screen (CUL-3075): a photo beside a PDF can still gain a page.
            onAddPage={shownPage && !shownPage.isPdf ? handleAddPage : undefined}
            // B-547 / D13 — one line per other pet; empty ⇒ nothing renders.
            alsoAdd={alsoAddTargets}
            onAlsoAdd={handleAlsoAdd}
            busy={capturing}
            onRename={() => { setMenuOpen(false); setSheet('name'); }}
            onDelete={confirmDelete}
          />

          <NameDocumentSheet
            visible={sheet === 'name'}
            initialTitle={detail.title}
            untitled={detail.untitled}
            onCancel={() => setSheet(null)}
            onSave={(title) => commit(() => renameVetDocument(detail.groupId, title))}
            saving={saving}
          />

          <DocumentKindSheet
            visible={sheet === 'kind'}
            current={detail.kind}
            onCancel={() => setSheet(null)}
            onSelect={(kind: VetDocumentKind) => commit(() => setVetDocumentKind(detail.groupId, kind))}
          />

          <DocumentDateSheet
            visible={sheet === 'date'}
            initialDate={detail.documentDate}
            onCancel={() => setSheet(null)}
            onSave={(date) => commit(() => setVetDocumentDate(detail.groupId, date))}
          />

          <DocumentNotesSheet
            visible={sheet === 'notes'}
            initialNotes={detail.notes ?? ''}
            onCancel={() => setSheet(null)}
            onSave={(notes) => commit(() => setVetDocumentNotes(detail.groupId, notes))}
            saving={saving}
          />

          <DocumentVisitSheet
            visible={sheet === 'visit'}
            visits={visits}
            current={detail.vetVisitId}
            petName={petName}
            onCancel={() => setSheet(null)}
            onSelect={(visitId) => commit(() => linkVetDocumentVisit(detail.groupId, visitId))}
          />
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorNeutralLight,
  },
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space1,
    paddingHorizontal: theme.space3,
  },
  scroll: {
    paddingHorizontal: theme.space2,
    paddingBottom: theme.space3,
    gap: 14,
  },
  titleBlock: {
    gap: 3,
  },
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  // Provenance sits below the title and quieter than it — the filename is what the
  // document was CALLED, never what it IS.
  file: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
  },
  // The untitled steady state (D11) reads quieter here for the same reason it does
  // in the library row: the document is real, it just hasn't been named.
  titleUntitled: {
    fontWeight: theme.weightRegular,
    color: theme.colorTextSecondary,
  },
  actions: {
    paddingHorizontal: theme.space2,
    paddingTop: theme.space1,
    paddingBottom: theme.space2,
  },
  goneTitle: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    textAlign: 'center',
  },
  goneBody: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextTertiary,
    textAlign: 'center',
  },
  goneLink: {
    fontSize: theme.textMD,
    fontWeight: theme.weightSemibold,
    color: colorRoles.action.onLight,
    marginTop: theme.space1,
  },
});

// Where a page added to the photo on screen is saved (CUL-3084, PM rulings A then c).
//
// Every reader orders an entry's pages by (page_index, created_at, id): this screen's query and
// summarize-visit's sources.ts alike. So a new page that takes the photo's LAST page_index, stamped
// after that page, sorts straight after it and before the next file when that file sits at a
// higher index: it joins the photo with no other row rewritten (renumbering was ruled out, and
// migration 044 left (group, page_index) non-unique on purpose). No app path writes a PDF above
// index 0 today, so this join reaches only an entry regrouped with distinct indices; the tie below
// is the shape a real photo-then-PDF entry has. The photo at the entry's end takes max + 1, as it
// always has.
//
// The tie: every PDF is saved at page_index 0, so a regrouped photo-then-PDF entry has the PDF on
// the photo's index, and a page added later would sort after the PDF. It goes to the entry's end
// instead, never inside a PDF, and entryFiles numbers the photo runs ("Photo 1", "Photo 2"), so it
// is named apart from the photo it was added to (ruling c). Where the entry already ends in
// another photo, it joins that one, under that photo's own number.
function joinPageIndex(
  pages: readonly VetDocumentPage[],
  run: { start: number; count: number } | null,
): { pageIndex: number; after: string | null } {
  const end = { pageIndex: Math.max(...pages.map((p) => p.pageIndex)) + 1, after: null };
  if (!run) return end;
  const last = pages[run.start + run.count - 1];
  const next = pages[run.start + run.count];
  if (!last || !next || next.pageIndex <= last.pageIndex) return end;
  return { pageIndex: last.pageIndex, after: last.createdAt };
}

// A shared index leaves created_at to order the pages, so each new page is stamped after the
// photo's last page even when this phone's clock runs behind the one that stamped it, and a
// millisecond after the new page before it. The camera hands back one page today; this keeps two
// in order if it ever hands back more.
function joinedRows<T extends { page_index: number; created_at: string; updated_at: string }>(
  rows: T[],
  after: string | null,
): T[] {
  if (after === null || rows.length === 0) return rows;
  const base = Math.max(new Date(rows[0].created_at).getTime(), new Date(after).getTime() + 1);
  return rows.map((r, i) => {
    const at = new Date(base + i).toISOString();
    return { ...r, page_index: rows[0].page_index, created_at: at, updated_at: at };
  });
}

/** A file id from the route, or null. */
function docIdOf(raw: string | string[] | undefined): string | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/** A page number from the route, or null: only a whole number from 1 opens at a page. */
function pdfPageOf(raw: string | string[] | undefined): number | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === 'string' && /^[1-9][0-9]{0,4}$/.test(v) ? Number(v) : null;
}
