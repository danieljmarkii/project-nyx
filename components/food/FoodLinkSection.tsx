// The food's one link, drawn in the food's form (docs/nyx-links-requirements.md
// §2.2; mock docs/culprit-links-mockups.html §07, P2 A, P3 A, P5 A).
//
// Every piece of the food link a screen draws lives in this file, so the flag-off
// differential (app/food/foodDetailLink.test.tsx) can stub this one namespace and
// compare. The screen holds the `links` gate; with it off this file is never
// rendered, so it makes no clipboard call, no request and no write (criterion 8).
//
// It edits the form's draft only. Nothing here writes: Save does, through
// lib/foodLink.ts. An address never reaches a log, a toast or an accessibility
// label: a link can be a key to what it points at (§6).
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActionSheetIOS, Alert, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, StyleSheet, TouchableOpacity, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { colorRoles, theme } from '../../constants/theme';
import { SectionLabel } from '../ui/SectionLabel';
import { TextLink } from '../ui/TextLink';
import { TextField } from '../ui/TextField';
import { ThemedText } from '../ui/ThemedText';
import { useSheetCap } from '../../hooks/useLayoutClass';
import { useSnackbarStore } from '../../store/snackbarStore';
import { checkLinkAddress, LINK_ADDRESS_REFUSAL_COPY, type LinkAddressRefusal } from '../../lib/linkAddress';
import { GENERIC_MARK, linkHostFor } from '../../lib/linkHosts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { recordWeekday } from '../../lib/recordDates';
import { focusAccessibilityOnTap } from '../../lib/a11yFocus';
import { toLocalDayKey } from '../../lib/utils';
import type { FoodLink, FoodLinkDraft } from '../../lib/foodLink';

export const FOOD_LINK_COPY = {
  section: 'Link',
  door: 'Paste a link',
  addTitle: 'Add a link',
  replaceTitle: 'Replace the link',
  help: 'Paste the address of this food’s page, like the product page or the feeding guide. Culprit opens it exactly as you pasted it.',
  field: 'Link',
  add: 'Add link',
  replace: 'Replace link',
  cancel: 'Cancel',
  added: 'Link added. Save to keep it.',
  notSaved: 'Not saved yet',
  // Unlike a log's Remove, this one waits for the form's Save (P2 A), so the row says so.
  removed: 'Link removed. Save to remove it from this food.',
  replaced: 'Link replaced. Save to keep the new one.',
  undo: 'Undo',
  copied: 'Link copied.',
  copyFailed: 'Couldn’t copy that link.',
  unnamedHost: 'Link',
  openFailed: 'Couldn’t open that link.',
  menuOpen: 'Open',
  menuReplace: 'Replace',
  menuCopy: 'Copy link',
  menuRemove: 'Remove link',
} as const;

// The shared refusals speak of a video in another app; a food's page is not one.
export function foodRefusalCopy(reason: LinkAddressRefusal): string {
  if (reason === 'not_web') return 'This doesn’t look like a web link. Copy the address from the page in your browser.';
  if (reason === 'too_long') return 'This link is too long to keep. Try copying the page’s address again from your browser.';
  return LINK_ADDRESS_REFUSAL_COPY[reason];
}

/** Where a tap takes the owner: the host's own app for a listed host, else the browser. */
export function opensInLine(link: FoodLink): string {
  const host = linkHostFor(link.url);
  if (host && host.id !== 'web') return `Opens in ${host.name}`;
  return Platform.OS === 'ios' ? 'Opens in Safari' : 'Opens in your browser';
}

/** *Added Tue, Dec 1* for a stored link; *Not saved yet* for one only in the form. */
export function addedLine(link: FoodLink, stored: boolean, now: Date = new Date()): string {
  if (!stored) return FOOD_LINK_COPY.notSaved;
  const day = recordWeekday(toLocalDayKey(new Date(link.addedAt)), toLocalDayKey(now));
  return day ? `Added ${day}` : FOOD_LINK_COPY.notSaved;
}

interface Props {
  draft: FoodLinkDraft;
  onAdd: (address: string) => void;
  onRemove: () => void;
  onUndo: () => void;
}

export function FoodLinkSection({ draft, onAdd, onRemove, onUndo }: Props) {
  const [sheet, setSheet] = useState<'add' | 'replace' | null>(null);
  const link = draft.link;
  const stored = link !== null && draft.saved !== null && draft.saved.addedAt === link.addedAt;
  // A stored address this phone reads no host from (written by another client) still
  // draws a row, so it can always be opened, replaced or removed.
  const host = link ? (linkHostFor(link.url) ?? { id: 'web' as const, name: FOOD_LINK_COPY.unnamedHost, mark: GENERIC_MARK }) : null;
  const [menuOpen, setMenuOpen] = useState(false);
  // §5.2: focus moves to the in-place Undo row when it appears, so a VoiceOver
  // owner hears what happened and lands on its Undo. No live region (C-44).
  const undoMessage = useRef<ComponentRef<typeof View>>(null);
  const undoKind = draft.undo?.kind ?? null;
  useEffect(() => {
    if (!undoKind) return;
    // Follows the owner's own Remove or Replace tap (CUL-3302's registry).
    focusAccessibilityOnTap(undoMessage.current);
  }, [undoKind]);

  const open = async (): Promise<void> => {
    if (!link) return;
    try {
      // Exactly as pasted (§6): no store, price, referral tag or tracking is ever added.
      await Linking.openURL(link.url);
    } catch {
      Alert.alert(FOOD_LINK_COPY.openFailed);
    }
  };

  const copy = async (): Promise<void> => {
    if (!link) return;
    try {
      await Clipboard.setStringAsync(link.url);
      useSnackbarStore.getState().show({ message: FOOD_LINK_COPY.copied });
    } catch {
      useSnackbarStore.getState().show({ message: FOOD_LINK_COPY.copyFailed });
    }
  };

  const menuActions: Array<{ label: string; run: () => void; destructive?: boolean }> = [
    { label: FOOD_LINK_COPY.menuOpen, run: () => { void open(); } },
    { label: FOOD_LINK_COPY.menuReplace, run: () => setSheet('replace') },
    { label: FOOD_LINK_COPY.menuCopy, run: () => { void copy(); } },
    { label: FOOD_LINK_COPY.menuRemove, run: onRemove, destructive: true },
  ];

  const menu = (): void => {
    if (!link || !host) return;
    const actions = menuActions;
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: host.name,
          options: [...actions.map((a) => a.label), FOOD_LINK_COPY.cancel],
          destructiveButtonIndex: actions.findIndex((a) => a.destructive),
          cancelButtonIndex: actions.length,
        },
        (i) => { actions[i]?.run(); },
      );
      return;
    }
    // Android's Alert keeps three buttons and drops the rest, Remove and Cancel with
    // them, so the other platforms get the bottom sheet P5 asks for.
    setMenuOpen(true);
  };


  return (
    <View style={styles.section} testID="food-link-section">
      <SectionLabel label={FOOD_LINK_COPY.section} />

      {link && host ? (
        <View style={styles.row}>
          <TouchableOpacity
            style={styles.rowMain}
            onPress={() => { void open(); }}
            activeOpacity={0.7}
            accessibilityRole="link"
            accessibilityLabel={`${host.name}. ${opensInLine(link)}. ${addedLine(link, stored)}`}
            testID="food-link-row"
          >
            <View style={styles.mark}>
                <ThemedText style={styles.markText}>{host.mark}</ThemedText>
            </View>
            <View style={styles.rowText}>
              <ThemedText variant="bodyStrong" numberOfLines={1}>{host.name}</ThemedText>
              <ThemedText variant="caption" style={styles.secondary} numberOfLines={1}>{opensInLine(link)}</ThemedText>
              <ThemedText variant="note" style={styles.tertiary}>{addedLine(link, stored)}</ThemedText>
            </View>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.more}
            onPress={menu}
            accessibilityRole="button"
            accessibilityLabel={`More for the ${host.name} link`}
            testID="food-link-more"
          >
            <ThemedText variant="bodyStrong" style={styles.secondary}>⋯</ThemedText>
          </TouchableOpacity>
        </View>
      ) : null}

      {draft.undo ? (
        <View style={styles.undo} testID="food-link-undo-row">
          <View ref={undoMessage} accessible style={styles.undoMessage}>
            <ThemedText variant="bodyStrong" style={styles.undoText}>
              {draft.undo.kind === 'removed' ? FOOD_LINK_COPY.removed : FOOD_LINK_COPY.replaced}
            </ThemedText>
          </View>
          <TextLink label={FOOD_LINK_COPY.undo} onPress={onUndo} testID="food-link-undo" />
        </View>
      ) : null}

      {!link ? (
        <TextLink label={FOOD_LINK_COPY.door} onPress={() => setSheet('add')} testID="food-link-door" />
      ) : null}

      {menuOpen && host ? (
        <MenuSheet
          title={host.name}
          actions={menuActions}
          onClose={() => setMenuOpen(false)}
        />
      ) : null}

      {sheet ? (
        <AddLinkSheet
          replacing={sheet === 'replace'}
          onCancel={() => setSheet(null)}
          onAdd={(address) => {
            setSheet(null);
            const replacing = link !== null || draft.undo !== null;
            onAdd(address);
            // A Replace says so in its own Undo row; only a first link needs the toast.
            if (!replacing) useSnackbarStore.getState().show({ message: FOOD_LINK_COPY.added });
          }}
        />
      ) : null}
    </View>
  );
}

function AddLinkSheet({ replacing, onCancel, onAdd }: {
  replacing: boolean;
  onCancel: () => void;
  onAdd: (address: string) => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const sheetCap = useSheetCap();
  const insets = useSafeAreaInsets();

  const submit = (): void => {
    const checked = checkLinkAddress(text);
    if (!checked.ok) {
      setError(foodRefusalCopy(checked.reason));
      return;
    }
    onAdd(checked.address);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onCancel} accessible={false} />
      {/* The field is focused on open, so the sheet rides above the keyboard. */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.keyboard} pointerEvents="box-none">
      <Pressable style={[styles.sheet, sheetCap, { paddingBottom: theme.space2 + insets.bottom }]} onPress={() => {}} accessibilityViewIsModal testID="food-link-sheet">
        <ThemedText variant="bodyStrong">{replacing ? FOOD_LINK_COPY.replaceTitle : FOOD_LINK_COPY.addTitle}</ThemedText>
        <ThemedText variant="caption" style={styles.secondary}>{FOOD_LINK_COPY.help}</ThemedText>
        {Clipboard.isPasteButtonAvailable ? (
          // Apple's own paste button: no permission alert, and it reads the clipboard only on its tap (§3.2).
          <Clipboard.ClipboardPasteButton
            acceptedContentTypes={['url', 'plain-text']}
            displayMode="iconAndLabel"
            style={styles.paste}
            onPress={(data) => {
              if (data.type === 'text') { setText(data.text); setError(null); }
            }}
          />
        ) : null}
        <TextField
          value={text}
          onChangeText={(t) => { setText(t); setError(null); }}
          placeholder="https://"
          accessibilityLabel={FOOD_LINK_COPY.field}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          autoFocus
          error={error}
          testID="food-link-field"
        />
        <View style={styles.actions}>
          <TextLink label={FOOD_LINK_COPY.cancel} tone="quiet" onPress={onCancel} />
          <TextLink
            label={replacing ? FOOD_LINK_COPY.replace : FOOD_LINK_COPY.add}
            onPress={submit}
            disabled={text.trim().length === 0}
            testID="food-link-add"
          />
        </View>
      </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** The ⋯ menu off iOS: the bottom sheet, every action and a Cancel (P5). */
function MenuSheet({ title, actions, onClose }: {
  title: string;
  actions: Array<{ label: string; run: () => void; destructive?: boolean }>;
  onClose: () => void;
}) {
  const sheetCap = useSheetCap();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessible={false} />
      <View style={styles.keyboard} pointerEvents="box-none">
        <View style={[styles.sheet, sheetCap, { paddingBottom: theme.space2 + insets.bottom }]} accessibilityViewIsModal testID="food-link-menu">
          <ThemedText variant="bodyStrong">{title}</ThemedText>
          {actions.map((a) => (
            <TextLink
              key={a.label}
              label={a.label}
              tone={a.destructive ? 'destructive' : 'action'}
              onPress={() => { onClose(); a.run(); }}
            />
          ))}
          <TextLink label={FOOD_LINK_COPY.cancel} tone="quiet" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // The section sits between the photos and the form's body, so it carries the body's gutter.
  section: {
    paddingHorizontal: theme.space3,
    paddingTop: theme.space2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: theme.hitTarget,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    minHeight: theme.hitTarget,
  },
  mark: {
    width: theme.hitTarget,
    height: theme.hitTarget,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorEventMedicationLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorEventMedicationInk,
  },
  rowText: { flex: 1 },
  secondary: { color: theme.colorTextSecondary },
  tertiary: { color: theme.colorTextTertiary },
  more: {
    width: theme.hitTarget,
    height: theme.hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  undo: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space2,
    paddingHorizontal: theme.space2,
    marginTop: theme.space1,
    borderRadius: theme.radiusSmall,
    borderWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
    borderColor: theme.colorBorderStrong,
    backgroundColor: theme.colorSurfaceSubtle,
  },
  undoMessage: { flex: 1 },
  undoText: { color: colorRoles.text.secondaryOnLight },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: theme.colorScrimBackdrop,
  },
  keyboard: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    padding: theme.space2,
    gap: theme.space1,
  },
  paste: {
    height: theme.hitTarget,
    alignSelf: 'flex-start',
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.space3,
  },
});
