// The record's link sheets (Links PR-04, CUL-3182; spec docs/nyx-links-requirements.md §3.2,
// §5.2; mock round 5 §01 frames 2 to 7):
//
//   • AddLinkSheet: *Add a video link*. Apple's own paste button when the clipboard holds a
//     URL (`ClipboardPasteButton`, iOS 16+, no permission alert); with nothing there the sheet
//     leads with *How to get a link* (GAP-5). One field, the one address rule
//     (`lib/linkAddress.ts`), and the preview under the field. **Add link never waits for it.**
//   • LinkMenuSheet: the ⋯ menu as a bottom sheet (P5 A), headed by the name, with the line on
//     what Remove does before the red row (Remove has no confirm, so that line is its warning).
//   • RenameLinkSheet: one field, empty, never prefilled, 80 characters (D-L5). Clearing a
//     saved name restores the display name.
//
// Each presents through `RisingSheet`; the section holds them in one `SheetPresence`, so one
// is down before the next goes up (C-14).

import * as Clipboard from 'expo-clipboard';
import { useContext, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { colorRoles, textStyles, theme } from '../../constants/theme';
import { checkLinkAddress, LINK_ADDRESS_REFUSAL_COPY } from '../../lib/linkAddress';
import { clipDisplayName } from '../../lib/clipName';
import { kindFromAddress, linkHostFor } from '../../lib/linkHosts';
import {
  ADD_LINK_BUTTON,
  ADD_SHEET_HELP,
  ADD_SHEET_HELP_EMPTY,
  ADD_SHEET_TITLE,
  FIELD_PLACEHOLDER,
  HOW_TO_HEADING,
  HOW_TO_ROWS,
  PAGE_TITLE_LEAD,
  RENAME_MAX,
  RENAME_TITLE,
  renameHelp,
  type LinkMenuModel,
  type MenuRow,
} from '../../lib/linkCards';
import { startLinkRead, type LinkRead } from '../../lib/linkPreviewRun';
import type { LinkPreview } from '../../lib/linkPage';
import { RisingSheet } from '../motion/RisingSheet';
import { Tick } from '../surfaces/waits/Tick';
import { PrimaryButton } from '../ui/PrimaryButton';
import { TextField } from '../ui/TextField';
import { ThemedText } from '../ui/ThemedText';

function useBottomInset(): number {
  return useContext(SafeAreaInsetsContext)?.bottom ?? 0;
}

// ── Add ──────────────────────────────────────────────────────────────────────

interface AddProps {
  /** The live addresses already on this log: a duplicate is refused with one line. */
  liveAddresses: readonly string[];
  /** The log's note: the name the card will carry leads with it (§5.1). */
  note: string | null;
  onCancel: () => void;
  /**
   * The checked address and the read already running for it. Never waits on the read.
   * Resolves true once the row landed; false keeps the sheet up with the paste in it.
   */
  onAdd: (address: string, read: LinkRead) => Promise<boolean>;
}

/** A typed address settles before it is read: one request per link, not one per keystroke. */
export const READ_SETTLE_MS = 400;

export function AddLinkSheet({ liveAddresses, note, onCancel, onAdd }: AddProps) {
  const bottomInset = useBottomInset();
  const [value, setValue] = useState('');
  // null until the clipboard has answered: neither the paste button nor the how-to shows
  // for a frame it might not belong to.
  const [clipboardHasUrl, setClipboardHasUrl] = useState<boolean | null>(null);
  const [read, setRead] = useState<LinkRead | null>(null);
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const added = useRef(false);

  useEffect(() => {
    let live = true;
    // `hasUrlAsync` answers yes or no and raises no alert (R-a, confirmed at PR-06). It
    // reads nothing else: no host, no address, until the owner taps Apple's paste button.
    Clipboard.hasUrlAsync()
      .then((has) => { if (live) setClipboardHasUrl(has); })
      .catch(() => { if (live) setClipboardHasUrl(false); });
    return () => { live = false; };
  }, []);

  const check = checkLinkAddress(value, liveAddresses);
  const address = check.ok ? check.address : null;

  // The preview fills in under the field (§3.2 step 4): one read per accepted address.
  useEffect(() => {
    if (!address) {
      setRead(null);
      setPreview(null);
      return;
    }
    setRead(null);
    setPreview(null);
    let live = true;
    const timer = setTimeout(() => {
      const next = startLinkRead(address);
      setRead(next);
      next.result.then((r) => { if (live) setPreview(r.preview); }).catch(() => undefined);
    }, READ_SETTLE_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [address]);

  const refusal = !check.ok && check.reason !== 'empty' ? LINK_ADDRESS_REFUSAL_COPY[check.reason] : null;
  const host = address ? linkHostFor(address) : null;
  const previewName = address
    ? clipDisplayName({ source: 'link', label: null, note, title: null, address, kind: kindFromAddress(address) }).text
    : null;
  const showPaste = clipboardHasUrl === true && Clipboard.isPasteButtonAvailable;
  const showHowTo = clipboardHasUrl === false && value.length === 0;

  function add() {
    if (!address || added.current) return;
    // Add is idempotent on the tap (§5.4): a second tap before the sheet leaves adds nothing.
    added.current = true;
    onAdd(address, read && read.address === address ? read : startLinkRead(address))
      .then((landed) => { if (!landed) added.current = false; })
      .catch(() => { added.current = false; });
  }

  return (
    <RisingSheet
      onRequestClose={onCancel}
      onScrimPress={onCancel}
      keyboardAvoiding
      style={[styles.sheet, { paddingBottom: theme.space3 + bottomInset }]}
      testID="link-add-sheet"
    >
      <View style={styles.grabber} />
      <ThemedText style={styles.title} accessibilityRole="header">{ADD_SHEET_TITLE}</ThemedText>
      <ThemedText style={styles.help}>{showHowTo ? ADD_SHEET_HELP_EMPTY : ADD_SHEET_HELP}</ThemedText>
      <View style={styles.fieldRow}>
        <TextField
          value={value}
          onChangeText={setValue}
          placeholder={FIELD_PLACEHOLDER}
          accessibilityLabel="Link"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          textContentType="URL"
          autoFocus
          returnKeyType="done"
          onSubmitEditing={add}
          error={refusal}
          containerStyle={styles.field}
          testID="link-add-field"
        />
        {showPaste ? (
          <Clipboard.ClipboardPasteButton
            acceptedContentTypes={['url', 'plain-text']}
            displayMode="iconAndLabel"
            cornerStyle="medium"
            backgroundColor={colorRoles.action.fill}
            foregroundColor={colorRoles.action.labelOnFill}
            style={styles.paste}
            onPress={(data) => {
              if (data.type === 'text') setValue(data.text);
            }}
          />
        ) : null}
      </View>
      {showHowTo ? (
        <View style={styles.howTo} accessible testID="link-how-to">
          <ThemedText style={styles.howToHeading}>{HOW_TO_HEADING}</ThemedText>
          {HOW_TO_ROWS.map((r) => (
            <View key={r.app} style={styles.howToRow}>
              <ThemedText style={styles.howToApp}>{r.app}</ThemedText>
              <ThemedText style={styles.howToSteps}>{r.steps}</ThemedText>
            </View>
          ))}
        </View>
      ) : null}
      {host ? (
        <View style={styles.preview} accessible testID="link-add-preview">
          <View style={styles.previewMark}>
            <ThemedText style={styles.previewMarkText}>{host.mark}</ThemedText>
          </View>
          <View style={styles.previewMid}>
            <ThemedText style={styles.previewName} numberOfLines={2}>{previewName}</ThemedText>
            <ThemedText style={styles.previewHost} numberOfLines={1}>{host.name}</ThemedText>
            {preview?.status === 'ok' && preview.title ? (
              <ThemedText style={styles.previewHost} numberOfLines={2}>{`${PAGE_TITLE_LEAD} ${preview.title}`}</ThemedText>
            ) : null}
          </View>
          <Tick working={read !== null && preview === null} testID="link-add-tick" />
        </View>
      ) : null}
      <PrimaryButton
        label={ADD_LINK_BUTTON}
        onPress={add}
        disabled={!address}
        style={styles.addButton}
        testID="link-add-confirm"
      />
    </RisingSheet>
  );
}

// ── Menu ─────────────────────────────────────────────────────────────────────

interface MenuProps {
  menu: LinkMenuModel;
  onCancel: () => void;
  onAction: (key: MenuRow['key']) => void;
}

export function LinkMenuSheet({ menu, onCancel, onAction }: MenuProps) {
  const bottomInset = useBottomInset();
  return (
    <RisingSheet
      onRequestClose={onCancel}
      onScrimPress={onCancel}
      style={[styles.sheet, { paddingBottom: theme.space3 + bottomInset }]}
      testID="link-menu-sheet"
    >
      <View style={styles.grabber} />
      <View style={styles.menuHead} accessible>
        <ThemedText style={styles.menuTitle} numberOfLines={2}>{menu.title}</ThemedText>
        {menu.subtitle ? <ThemedText style={styles.menuSub}>{menu.subtitle}</ThemedText> : null}
        {menu.address ? (
          <ThemedText style={styles.menuSub} numberOfLines={1} accessibilityElementsHidden importantForAccessibility="no">
            {menu.address}
          </ThemedText>
        ) : null}
        <ThemedText style={styles.menuMessage}>{menu.message}</ThemedText>
      </View>
      {menu.rows.map((r) => (
        <Pressable
          key={r.key}
          style={styles.menuRow}
          onPress={() => onAction(r.key)}
          accessibilityRole="button"
          testID={`link-menu-${r.key}`}
        >
          <ThemedText style={r.destructive ? styles.menuRowDestructive : styles.menuRowText}>{r.label}</ThemedText>
        </Pressable>
      ))}
      <Pressable style={styles.menuRow} onPress={onCancel} accessibilityRole="button" testID="link-menu-cancel">
        <ThemedText style={styles.menuCancel}>Cancel</ThemedText>
      </Pressable>
    </RisingSheet>
  );
}

// ── Rename ───────────────────────────────────────────────────────────────────

interface RenameProps {
  hostName: string | null;
  /** Whether the item already carries a name: then an empty Save clears it. */
  named: boolean;
  onCancel: () => void;
  onSave: (label: string | null) => void;
}

export function RenameLinkSheet({ hostName, named, onCancel, onSave }: RenameProps) {
  const bottomInset = useBottomInset();
  // Never prefilled (D-L5): the owner types a name, or clears the one they gave.
  const [value, setValue] = useState('');
  const trimmed = value.trim();
  const canSave = trimmed.length > 0 || named;
  return (
    <RisingSheet
      onRequestClose={onCancel}
      onScrimPress={onCancel}
      keyboardAvoiding
      style={[styles.sheet, { paddingBottom: theme.space3 + bottomInset }]}
      testID="link-rename-sheet"
    >
      <View style={styles.grabber} />
      <ThemedText style={styles.title} accessibilityRole="header">{RENAME_TITLE}</ThemedText>
      <ThemedText style={styles.help}>{renameHelp(hostName)}</ThemedText>
      <TextField
        value={value}
        onChangeText={setValue}
        accessibilityLabel="Name"
        maxLength={RENAME_MAX}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => { if (canSave) onSave(trimmed || null); }}
        containerStyle={styles.field}
        testID="link-rename-field"
      />
      <PrimaryButton
        label="Save"
        onPress={() => onSave(trimmed || null)}
        disabled={!canSave}
        style={styles.addButton}
        testID="link-rename-save"
      />
    </RisingSheet>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingHorizontal: theme.space3,
    paddingTop: theme.space2,
  },
  grabber: {
    alignSelf: 'center',
    width: theme.space4 + theme.space0_5,
    height: theme.space0_5,
    borderRadius: theme.radiusFull,
    backgroundColor: theme.colorBorderStrong,
    marginBottom: theme.space2,
  },
  title: {
    ...textStyles.heading,
    color: theme.colorTextPrimary,
  },
  help: {
    ...textStyles.captionParagraph,
    color: theme.colorTextSecondary,
    marginTop: theme.space1,
  },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: theme.space2,
  },
  field: {
    flex: 1,
  },
  paste: {
    height: theme.hitTarget,
    width: theme.space6 + theme.space3,
    marginLeft: theme.space1,
  },
  howTo: {
    marginTop: theme.space2,
    padding: theme.space2,
    backgroundColor: theme.colorSurfaceSubtle,
    borderRadius: theme.radiusSmall,
  },
  howToHeading: {
    ...textStyles.bodyStrong,
    color: theme.colorTextPrimary,
    marginBottom: theme.space0_5,
  },
  howToRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: theme.space0_5,
  },
  howToApp: {
    ...textStyles.caption,
    color: theme.colorTextPrimary,
  },
  howToSteps: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
  },
  preview: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: theme.space2,
    padding: theme.space2,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
  },
  previewMark: {
    width: theme.space5 - theme.space1,
    height: theme.space5 - theme.space1,
    borderRadius: theme.radiusSmall,
    backgroundColor: colorRoles.medication.wash,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: theme.space2,
  },
  previewMarkText: {
    ...textStyles.bodyStrong,
    color: colorRoles.medication.textOnLight,
  },
  previewMid: {
    flex: 1,
  },
  previewName: {
    ...textStyles.bodyStrong,
    color: theme.colorTextPrimary,
  },
  previewHost: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
  },
  addButton: {
    marginTop: theme.space3,
  },
  menuHead: {
    paddingBottom: theme.space2,
    borderBottomWidth: 1,
    borderBottomColor: theme.colorBorder,
  },
  menuTitle: {
    ...textStyles.bodyStrong,
    color: theme.colorTextPrimary,
  },
  menuSub: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
  },
  menuMessage: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
    marginTop: theme.space1,
  },
  menuRow: {
    minHeight: theme.hitTarget + theme.space1,
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderBottomColor: theme.colorBorder,
  },
  menuRowText: {
    ...textStyles.body,
    color: colorRoles.action.onLight,
  },
  menuRowDestructive: {
    ...textStyles.body,
    color: colorRoles.destructive.onLight,
  },
  menuCancel: {
    ...textStyles.bodyStrong,
    color: theme.colorTextSecondary,
  },
});
