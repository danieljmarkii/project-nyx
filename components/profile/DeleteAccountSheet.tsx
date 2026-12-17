import { useState } from 'react';
import {
  KeyboardAvoidingView, Modal, Platform, Pressable,
  StyleSheet, TextInput, TouchableOpacity, View,
} from 'react-native';
import { ThemedText } from '../ui/ThemedText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { theme } from '../../constants/theme';
import { WhorlSpinner } from '../brand/WhorlSpinner';
import { supabase } from '../../lib/supabase';
import { useAuthStore } from '../../store/authStore';
import { useIsOnline } from '../../hooks/useIsOnline';
import { getIsOnline } from '../../lib/network';
import { purgeStoredAuthSession, wipeLocalSession } from '../../lib/session';
import {
  DELETE_CONFIRM_PHRASE,
  canConfirmAccountDeletion,
  deleteAccountConfirmBody,
  requestAccountDeletion,
} from '../../lib/account';
import { useSheetCap } from '../../hooks/useLayoutClass';

interface DeleteAccountSheetProps {
  visible: boolean;
  /** Active-pet names — drives the single- vs multi-pet confirm copy (FR-10). */
  petNames: string[];
  onClose: () => void;
}

const OFFLINE_MSG = "You'll need a connection to delete your account.";
// The card's side inset, which the unfolded Duo's column keeps (CUL-2243).
const CARD_MARGIN_X = 14;
const FAILED_MSG = "We couldn't finish deleting your account. Check your connection and try again.";

// Destructive type-to-confirm account deletion (B-039 FR-9…FR-12) with re-auth
// hardening (B-119). One surface, no modal-on-modal: type DELETE and enter the
// account password to arm, a single red action, honest copy, no dark patterns
// (no pre-checked "deactivate", no guilt copy, no hidden button). Disabled
// offline (FR-11). On confirm the password is re-verified server-side by the
// Edge Function (against the token-holder's own email) BEFORE any delete, so a
// wrong password returns a 401 and nothing is destroyed — surfaced here as an
// inline field error. On success: sign out locally, which fires the SIGNED_OUT
// wipe (clearLocalData + active-pet clear + petStore.reset) and routes to auth,
// where a brief confirmation shows.
export function DeleteAccountSheet({ visible, petNames, onClose }: DeleteAccountSheetProps) {
  const sheetCap = useSheetCap(CARD_MARGIN_X);
  const insets = useSafeAreaInsets();
  const online = useIsOnline();
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [inFlight, setInFlight] = useState(false);
  const [failed, setFailed] = useState(false);
  // Server-driven "that's not your password" (the function's 401), cleared the
  // moment the owner edits the field so a stale mismatch never lingers under a
  // corrected value.
  const [reauthError, setReauthError] = useState<string | null>(null);

  const canConfirm = canConfirmAccountDeletion({ typed, password, online, inFlight });

  function handleClose() {
    if (inFlight) return; // never dismiss mid-delete
    setTyped('');
    setPassword('');
    setFailed(false);
    setReauthError(null);
    onClose();
  }

  async function handleDelete() {
    if (!canConfirm) return;
    setFailed(false);
    setReauthError(null);

    // Final connectivity re-check the instant before firing (FR-11): the reactive
    // flag can lag a just-dropped connection. Belt-and-suspenders — the invoke
    // itself also fails honestly offline, never a false success.
    if (!(await getIsOnline())) {
      return; // `online` flips false via the listener; the offline message renders
    }

    setInFlight(true);

    // Re-auth + delete in one call (B-119): the Edge Function re-verifies the
    // password — against the token-holder's OWN email, never trusting the client —
    // BEFORE any delete, so a wrong password returns a 401 (reason:'reauth') and
    // nothing is destroyed. A single SERVER-side sign-in is deliberate: a second
    // client-side sign-in would double the auth round-trips per deletion and can
    // 429 a correct password on a tight rate limit (rls-privacy review, B-119).
    const result = await requestAccountDeletion(password);
    if (result.ok) {
      // Arm the auth-screen confirmation, then sign out LOCAL-only: the server
      // session is already gone with the account, so a local sign-out is enough
      // to fire the SIGNED_OUT wipe + route to auth without a doomed server
      // round-trip. Leave inFlight set — the route swap unmounts this sheet.
      useAuthStore.getState().setJustDeletedAccount(true);
      // signOut normally emits SIGNED_OUT, whose handler runs the FR-9 wipe and
      // routes to auth. It can fail two ways, and in both that may not have fired:
      // a throw, or a RESOLVED `{ error }`. auth-js hands back a network or 5xx
      // failure of /logout without throwing and without removing the session
      // (CUL-1461). Either way, run the same teardown here (idempotent if it did
      // fire) so a deleted account never leaves pet-health data on the device, then
      // route to auth ourselves.
      //
      // The teardown also does the storage half of auth-js's own `_removeSession` and what
      // the SIGNED_OUT handler would have, since neither ran: it removes the persisted
      // session (the deleted account's email and tokens, in both keychain tiers, which
      // survive uninstall) and the PKCE verifier beside it, and clears the store's
      // session, which otherwise keeps sync armed and lets Back from the login screen
      // re-enter the app as the deleted account (rls-privacy-reviewer). The keychain goes
      // FIRST: an app killed mid-teardown must not leave the credential behind. Then the
      // handler's own order: wipe, then the session.
      const teardown = async (e: unknown) => {
        console.warn('[DeleteAccountSheet] local signOut after delete failed:', e);
        // The shared purge reads the keychain back (CUL-1974). A credential that survives
        // it is already dead (the server deleted the account and its sessions), so the
        // teardown still finishes rather than stranding the owner on this sheet.
        if (!(await purgeStoredAuthSession())) {
          console.warn('[DeleteAccountSheet] the deleted account\'s stored session may survive');
        }
        // Links PR-13 (criterion 17): an account deletion leaves no phone clip behind.
        await wipeLocalSession({ clips: { kind: 'purge' } });
        useAuthStore.getState().setSession(null);
        router.replace('/(auth)/login');
      };
      try {
        const { error } = await supabase.auth.signOut({ scope: 'local' });
        if (error) await teardown(error);
      } catch (e) {
        await teardown(e);
      }
      return;
    }
    setInFlight(false);
    if (result.reason === 'reauth') {
      // Wrong password — inline on the field, so the owner can correct and retry.
      // Nothing was deleted; the function refused before any destructive step.
      setReauthError('That doesn’t match your password.');
    } else {
      // Transport / server failure — the generic retryable banner.
      setFailed(true);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.scrim} onPress={handleClose} />
        <View style={[styles.card, { marginBottom: insets.bottom + 18 }, sheetCap]}>
          <ThemedText style={styles.title}>Delete your account?</ThemedText>
          <ThemedText style={styles.body}>{deleteAccountConfirmBody(petNames)}</ThemedText>

          <ThemedText style={styles.inputLabel}>Type {DELETE_CONFIRM_PHRASE} to confirm</ThemedText>
          <TextInput
            style={styles.input}
            value={typed}
            onChangeText={(t) => { setTyped(t); if (failed) setFailed(false); }}
            placeholder={DELETE_CONFIRM_PHRASE}
            placeholderTextColor={theme.colorTextDisabled}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            editable={!inFlight}
            accessibilityLabel={`Type ${DELETE_CONFIRM_PHRASE} to confirm account deletion`}
          />

          {/* Re-auth (B-119): the password confirms it's really the account
              owner, not whoever happens to be holding an unlocked phone. */}
          <ThemedText style={styles.inputLabel}>Enter your password</ThemedText>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={(t) => {
              setPassword(t);
              if (reauthError) setReauthError(null);
              if (failed) setFailed(false);
            }}
            placeholder="Password"
            placeholderTextColor={theme.colorTextDisabled}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            textContentType="password"
            editable={!inFlight}
            accessibilityLabel="Enter your password to confirm account deletion"
          />
          {reauthError && <ThemedText style={styles.reauthErrorMsg}>{reauthError}</ThemedText>}

          {!online && <ThemedText style={styles.offlineMsg}>{OFFLINE_MSG}</ThemedText>}
          {failed && <ThemedText style={styles.failedMsg}>{FAILED_MSG}</ThemedText>}

          <TouchableOpacity
            style={[styles.deleteBtn, !canConfirm && styles.deleteBtnDisabled]}
            onPress={handleDelete}
            disabled={!canConfirm}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canConfirm }}
          >
            {inFlight
              ? <WhorlSpinner size="sm" tint={theme.colorSurface} />
              : <ThemedText style={styles.deleteBtnText}>Delete account</ThemedText>}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.cancelBtn}
            onPress={handleClose}
            disabled={inFlight}
            activeOpacity={0.7}
            accessibilityRole="button"
            hitSlop={8}
          >
            <ThemedText style={styles.cancelText}>Cancel</ThemedText>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: theme.colorScrim,
  },
  card: {
    // 14 / +18 below mirror ArchivePetSheet so the two floating confirm sheets
    // share identical insets (off-grid by intent; tokenizing the archetype across
    // both sheets is a separate cleanup).
    marginHorizontal: CARD_MARGIN_X,
    backgroundColor: theme.colorSurface,
    borderRadius: theme.radiusLarge,
    paddingTop: theme.space3,
    paddingHorizontal: theme.space2,
    paddingBottom: theme.space2,
  },
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    textAlign: 'center',
  },
  body: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightBody,
    textAlign: 'center',
    marginTop: theme.space1,
  },
  inputLabel: {
    fontSize: theme.textXS,
    fontWeight: theme.weightMedium,
    color: theme.colorTextSecondary,
    textTransform: 'uppercase',
    letterSpacing: theme.trackingWide,
    marginTop: theme.space3,
    marginBottom: theme.space1,
  },
  input: {
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    paddingHorizontal: theme.space2,
    paddingVertical: 13,
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
    backgroundColor: theme.colorSurface,
    letterSpacing: theme.trackingWide,
  },
  offlineMsg: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
    textAlign: 'center',
    marginTop: theme.space2,
  },
  failedMsg: {
    fontSize: theme.textSM,
    color: theme.colorDestructive,
    textAlign: 'center',
    marginTop: theme.space2,
  },
  // The re-auth mismatch (B-119) — sits tight under the password field, not with
  // the sheet-level status messages, so it reads as a field error.
  reauthErrorMsg: {
    fontSize: theme.textSM,
    color: theme.colorDestructive,
    marginTop: theme.space1,
  },
  deleteBtn: {
    backgroundColor: theme.colorDestructive,
    borderRadius: theme.radiusMedium,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    marginTop: theme.space2,
  },
  deleteBtnDisabled: {
    backgroundColor: theme.colorBorderStrong,
  },
  deleteBtnText: {
    color: theme.colorSurface,
    fontSize: theme.textMD,
    fontWeight: theme.weightSemibold,
  },
  cancelBtn: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    marginTop: 4,
  },
  cancelText: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
  },
});
