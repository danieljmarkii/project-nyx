import { useCallback, useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { colorRoles, theme } from '../constants/theme';
import { Card, Header, ThemedText } from '../components/ui';
import { OwnerAvatar } from '../components/settings/OwnerAvatar';
import { SettingsRow } from '../components/settings/SettingsRow';
import { ComingSoonLabel } from '../components/settings/ComingSoonLabel';
import { OwnerNameRow } from '../components/profile/OwnerNameRow';
import { DeleteAccountSheet } from '../components/profile/DeleteAccountSheet';
import { supabase } from '../lib/supabase';
import { buildSupportMailto, formatAppVersion, formatJsBundle } from '../lib/support';
import { formatLayoutReadout, showsLayoutReadout, useLayoutReadout } from '../hooks/useLayoutClass';
import { showNoMailFallback } from '../lib/supportFallback';
import {
  APP_VERSION,
  APP_BUILD,
  PLATFORM,
  JS_UPDATE_ID,
  JS_CHANNEL,
  JS_IS_EMBEDDED,
} from '../lib/appInfo';
import {
  SUPPORT_EMAIL,
  PRIVACY_POLICY_URL,
  TERMS_URL,
  DISCLAIMER_URL,
  LEGAL_LINKS_ENABLED,
} from '../constants/links';
import {
  confirmClipLossForNextSignOut, flushForSignOut, unsentSignOutWarning, withdrawClipLossConfirmation,
} from '../lib/session';
import { releaseClipHoldsBeforeSignOut } from '../lib/phoneClips';
import { usePetStore } from '../store/petStore';
import { useAuthStore } from '../store/authStore';
import { setOpeningWanted, useOpeningStore } from '../store/openingStore';
import { useBetaShelf } from '../hooks/useBetaShelf';
import { useAiConsentStore, loadAiConsent } from '../store/aiConsentStore';
import { useKeepLossStore } from '../store/keepLossStore';
import {
  SETTINGS_ROW_LABEL,
  SETTINGS_ROW_SUBLABEL,
  SETTINGS_VALUE_NOT_SET,
  SETTINGS_VALUE_OFF,
  SETTINGS_VALUE_ON,
} from '../constants/aiConsentCopy';

// "You" — the owner's account & settings home (B-283, spec §4). A doorway from
// the Home-header avatar (§4.1), NOT a fifth tab: the user actions that used to
// be wedged into the pet-scoped Pet tab (owner name / Sign out / Delete account)
// live here now, alongside support, legal, the medical disclaimer, and the app
// version — the four App-Store items (B-229/230/231/270) + the support email
// (B-273) that were waiting on a screen that didn't exist.
//
// PR 2 builds Account / Support / About / account-actions / version. The
// Preferences→Notifications row (PR 3) drops one SettingsRow into its card later —
// kept out here so no row points at a screen that doesn't exist yet (§10 PR plan;
// the "no dead ends" rule). The Share-feedback row (PR 4) is wired below.
//
// APP_VERSION / APP_BUILD / PLATFORM are read once at the UI boundary in
// lib/appInfo and formatted by the pure lib/support helpers — shared with the
// Share-feedback composer (§D8) so the two support-path mailtos read one source
// of truth for what "version" means (§4.5: a missing build degrades to
// "Culprit v1.0.0", never blank).

const OPENING_ROW_LABEL = 'Opening animation';

export default function SettingsScreen() {
  const layoutReadout = useLayoutReadout();
  const email = useAuthStore((s) => s.user?.email);
  const pets = usePetStore((s) => s.pets);
  // Beta features (B-712 PR 3; B-747 fix, W1-PR-0) — Gate 1: the row exists only
  // for an account eligible for ≥1 beta, as an OR over the WHOLE registry via
  // useBetaShelf. (It shipped gated on `widget_enabled` alone, which hid the shelf
  // from an account allowlisted only for a later beta — the B-747 bug; the fold the
  // old comment promised "when a second beta lands" is this hook.) A non-eligible
  // owner's Settings looks exactly as before — no row, no hint the program exists.
  // The "N on" count (OPEN-2) is the same derivation's activeCount: eligible
  // (Gate 1) AND opted in (Gate 2), never counting an opted-in-but-no-longer-
  // eligible beta (a killed flag) — that feature has already stopped rendering for
  // this account, so it isn't "on".
  const { eligible: eligibleBetas, activeCount: activeBetaCount } = useBetaShelf();
  const betaEligible = eligibleBetas.length > 0;
  const openingOn = useOpeningStore((s) => s.enabled);
  const openingWanted = useOpeningStore((s) => s.wanted);
  const [deleteVisible, setDeleteVisible] = useState(false);
  // CUL-1834 (frame I): the AI reading row's value, from the consent cache for THIS
  // account. Re-read on every focus so it is right after a change on another phone or
  // on the pushed screen. Until a read answers the value is left blank rather than
  // guessed (C-12): "Not set" is a claim about the record, not a loading state.
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const consentUserId = useAiConsentStore((s) => s.userId);
  const consentRow = useAiConsentStore((s) => s.row);
  useFocusEffect(
    useCallback(() => {
      if (userId) loadAiConsent(userId).catch((e) => console.warn('[Settings] consent read failed:', e));
    }, [userId]),
  );
  const aiReadingValue =
    !userId || consentUserId !== userId || consentRow === undefined ? null
      : consentRow === null ? SETTINGS_VALUE_NOT_SET
        : consentRow.granted ? SETTINGS_VALUE_ON
          : SETTINGS_VALUE_OFF;
  // B-430 — the pre-sign-out flush is a network round trip; disable the row while
  // it runs so a second tap can't start a parallel drain.
  const [signingOut, setSigningOut] = useState(false);

  function handleBack() {
    // Pushed from the Home tab, so back pops to it. Guarded for the deep-link /
    // no-history case (mirrors the auth screens) so back is never a dead no-op.
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  }

  async function handleContactSupport() {
    const url = buildSupportMailto(SUPPORT_EMAIL, {
      version: APP_VERSION,
      build: APP_BUILD,
      platform: PLATFORM,
      // Unabbreviated here: triage matches this against an EAS update (CUL-690).
      jsBundle: formatJsBundle(JS_UPDATE_ID, JS_IS_EMBEDDED, JS_CHANNEL),
    });
    try {
      const canOpen = await Linking.canOpenURL(url);
      if (!canOpen) {
        showNoMailFallback(SUPPORT_EMAIL);
        return;
      }
      await Linking.openURL(url);
    } catch (e) {
      console.warn('[Settings] open support mailto failed:', e);
      showNoMailFallback(SUPPORT_EMAIL);
    }
  }

  async function openLegal(url: string, title: string) {
    // Only reachable once LEGAL_LINKS_ENABLED flips on (PR 5); wired now so the
    // flag-flip is the only change. A failed open is honest, never silent.
    try {
      await Linking.openURL(url);
    } catch (e) {
      console.warn('[Settings] open legal link failed:', e);
      Alert.alert("Couldn't open link", `You can find our ${title} at ${url}.`);
    }
  }

  // signOut can THROW (network reject), not only return { error } — so try/catch,
  // mirroring DeleteAccountSheet, or a rejection inside an async Alert handler is
  // unhandled and the owner gets no feedback. SIGNED_OUT (app/_layout.tsx) runs the
  // FR-9 local wipe + routes away.
  async function doSignOut(clipsConfirmed: boolean) {
    try {
      // B-280 FR-20 (§7.2.4): mark this as a DELIBERATE sign-out so the SIGNED_OUT
      // handler routes it to the Landing WITHOUT the "you were signed out" banner —
      // that banner is for an INVOLUNTARY eviction on another device. Cleared again
      // if the sign-out never happens, so a stale marker can't suppress a later
      // genuine eviction banner.
      useAuthStore.getState().setDeliberateSignOut(true);
      // CUL-3232: a sign-out that purges the clips first lets go of this install's holder id on
      // the server, while the session can still write (best effort; lib/phoneClips.ts).
      if (clipsConfirmed) await releaseClipHoldsBeforeSignOut();
      const { error } = await supabase.auth.signOut();
      if (error) {
        useAuthStore.getState().setDeliberateSignOut(false);
        useKeepLossStore.getState().consumeAccepted();
        withdrawClipLossConfirmation();
        console.warn('[Settings] sign out failed:', error.message);
        Alert.alert("Couldn't sign out", 'Check your connection and try again.');
      }
    } catch (e) {
      useAuthStore.getState().setDeliberateSignOut(false);
      useKeepLossStore.getState().consumeAccepted();
      withdrawClipLossConfirmation();
      console.warn('[Settings] sign out threw:', e);
      Alert.alert("Couldn't sign out", 'Check your connection and try again.');
    }
  }

  // B-430 — sign-out is the one routine action that can destroy data. The wipe that
  // follows SIGNED_OUT clears local SQLite including rows still at synced = 0, so
  // anything captured offline and not yet pushed is gone. Two steps close that:
  // FLUSH first (send what can be sent — the owner is usually online and this
  // resolves silently), then, only if something is genuinely still unsent, SAY SO
  // and let them decide. The confirm names the count; it never resolves this
  // silently in either direction.
  function handleSignOut() {
    Alert.alert('Sign out', 'You can sign back in anytime.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          setSigningOut(true);
          let warning: ReturnType<typeof unsentSignOutWarning> = null;
          // Links PR-13 (criterion 17): the phone clips are purged only when the count was
          // read, so the owner was told (or there was nothing to tell). A drain that threw read
          // no count: that sign-out holds the clips for this account instead.
          let counted = false;
          try {
            warning = unsentSignOutWarning(await flushForSignOut());
            counted = true;
          } catch (e) {
            // flushForSignOut is best-effort by construction, but a throw here must
            // never trap the owner in the app — fall through and sign out.
            console.warn('[Settings] pre-sign-out drain failed:', e);
          } finally {
            setSigningOut(false);
          }
          if (!warning) {
            if (counted) confirmClipLossForNextSignOut();
            await doSignOut(counted);
            return;
          }
          Alert.alert(warning.title, warning.message, [
            { text: 'Stay signed in', style: 'cancel' },
            {
              text: 'Sign out anyway',
              style: 'destructive',
              // The owner was told and chose: the SIGNED_OUT handler says nothing more (CUL-2573).
              onPress: () => {
                useKeepLossStore.getState().acceptNextSignOut();
                confirmClipLossForNextSignOut();
                void doSignOut(true);
              },
            },
          ]);
        },
      },
    ]);
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Header title="You" leading="back" onLeadingPress={handleBack} />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* ── Account ── */}
        <Card style={styles.accountCard}>
          <View style={styles.identity}>
            <OwnerAvatar email={email} size={44} />
            <View style={styles.identityText}>
              <Text style={styles.identityEmail} numberOfLines={1}>
                {email ?? 'Signed in'}
              </Text>
              {/* The email-change note lives with its referent — the account
                  email directly above it — so the card's label+caption pattern
                  reads correctly, instead of the note stranding under Change
                  password and being misread as the password path (PM screenshot
                  2026-08-08; Designer call, superseding PR #607's divider patch).
                  Support is the honest route in v1: in-app email change is
                  deferred (B-427), and nyx-voice Pattern 3 bars "coming soon" —
                  this keeps the §11/B-429 lost-mailbox breadcrumb. Copy verbatim
                  from spec §5.7. Gated on a real email so it never sits under the
                  'Signed in' fallback. */}
              {email ? (
                <Text style={styles.accountNote}>
                  To change your account email, contact support.
                </Text>
              ) : null}
            </View>
          </View>
          <View style={styles.accountDivider} />
          {/* §7.1 — the vet report's "Owner:" line reads this name (relocated from
              the Pet tab, §4.3). */}
          <OwnerNameRow />
          <View style={styles.accountDivider} />
          {/* B-280 PR 3 (§5.7, D4) — the in-app Change-password screen. A pure
              chevron nav row (not a SettingsRow, to align with this card's padded
              inline rows) with NO trailing caption — nothing under it can be
              misread as a support route for the password (Designer call; the
              email note now lives in the identity block above). */}
          <TouchableOpacity
            style={styles.changePasswordRow}
            onPress={() => router.push('/settings/password')}
            activeOpacity={0.6}
            accessibilityRole="button"
            accessibilityLabel="Change password"
            accessibilityHint="Opens a screen to change your account password"
          >
            <Text style={styles.changePasswordLabel}>Change password</Text>
            <ChevronRight size={18} color={theme.colorTextTertiary} strokeWidth={2} />
          </TouchableOpacity>
        </Card>

        {/* ── Preferences ── */}
        <Card noPadding>
          {/* Notifications is LIVE as of B-661 PR 3: the pushed screen carries a
              real Daily-summary toggle, so this doorway is a plain nav row — no
              "Coming soon" marker (that would now be false, and beside a working
              toggle it is the nyx-voice Pattern 3 placeholder). The safety gate
              still lives on the pushed screen (no armed med-reminder, D7).
              Preferences holds only this row in v1; the Share-feedback row (PR 4)
              lands in the Support card below (§4.2). */}
          <SettingsRow
            first
            label="Notifications"
            sublabel="A summary of the day, every evening"
            chevron
            onPress={() => router.push('/settings/notifications')}
            accessibilityHint="Opens your notification settings"
          />
          {/* CUL-1834 (frame I): always present, for every account. This is the path
              the App Review notes name, so it never hides behind a flag. */}
          <SettingsRow
            label={SETTINGS_ROW_LABEL}
            sublabel={SETTINGS_ROW_SUBLABEL}
            chevron
            trailing={aiReadingValue ? <ThemedText style={styles.rowValue}>{aiReadingValue}</ThemedText> : undefined}
            onPress={() => router.push('/settings/ai-reading')}
            accessibilityLabel={aiReadingValue ? `${SETTINGS_ROW_LABEL}, ${aiReadingValue}` : undefined}
            accessibilityHint="Opens your AI reading setting"
          />
          {/* The opening (CUL-3360): here only where the opening is. About this phone, so it
              stays through a sign out and is read before the next launch's first frame. */}
          {openingOn && (
            <SettingsRow
              label={OPENING_ROW_LABEL}
              sublabel="Plays when you open Culprit"
              trailing={
                <Switch
                  value={openingWanted}
                  onValueChange={setOpeningWanted}
                  trackColor={{ true: colorRoles.action.onLight, false: theme.colorBorderStrong }}
                  ios_backgroundColor={theme.colorBorderStrong}
                  accessibilityLabel={OPENING_ROW_LABEL}
                />
              }
            />
          )}
          {/* Early access (B-712) — rendered ONLY for an eligible account (Gate 1).
              Points at the self-serve opt-in shelf. The "N on" count (OPEN-2,
              resolved PR 4) is a quiet trailing note shown only when ≥1 beta is
              eligible AND opted in — hidden at 0 so an eligible owner who's turned
              nothing on sees a clean doorway, not a deadening "0 on" (Principle 5).
              Notifications is always present above, so this is a normal (non-`first`)
              row. Owner-facing it is never "beta" (CUL-70): the word reads as an
              unfinished app to App Review (Guideline 2.2), so the label, the subtitle,
              and what VoiceOver speaks all say early access; the code's names stay. */}
          {betaEligible && (
            <SettingsRow
              label="Early access"
              sublabel="Try new features early"
              chevron
              trailing={
                activeBetaCount > 0 ? (
                  <Text style={styles.betaCount}>{activeBetaCount} on</Text>
                ) : undefined
              }
              onPress={() => router.push('/settings/beta')}
              // Fold the count into the label so a screen reader hears "Early
              // access, 1 on", not just the trailing decorative Text.
              accessibilityLabel={
                activeBetaCount > 0 ? `Early access, ${activeBetaCount} on` : undefined
              }
              accessibilityHint="Opens the early-access features you can switch on"
            />
          )}
        </Card>

        {/* ── Support ── */}
        <Card noPadding>
          <SettingsRow
            first
            label="Contact support"
            sublabel="We usually reply within a day"
            onPress={handleContactSupport}
            chevron
            accessibilityHint="Opens an email to our support team, prefilled with your app version"
          />
          {/* Share feedback (§6/§D8) — product input, not a help ticket, so it
              pushes its own composer rather than opening a mailto straight away. */}
          <SettingsRow
            label="Share feedback"
            sublabel="Tell us what's working, or what could be better"
            onPress={() => router.push('/settings/feedback')}
            chevron
            accessibilityHint="Opens a screen to write feedback and send it from your mail app"
          />
        </Card>

        {/* ── About ── */}
        <Card noPadding>
          <SettingsRow
            first
            label="Privacy policy"
            disabled={!LEGAL_LINKS_ENABLED}
            chevron={LEGAL_LINKS_ENABLED}
            trailing={LEGAL_LINKS_ENABLED ? undefined : <ComingSoonLabel />}
            // Fold the "Coming soon" state into the label for screen readers, so a
            // disabled row announces why it's inert, not just "dimmed".
            accessibilityLabel={LEGAL_LINKS_ENABLED ? undefined : 'Privacy policy — coming soon'}
            onPress={
              LEGAL_LINKS_ENABLED
                ? () => openLegal(PRIVACY_POLICY_URL, 'privacy policy')
                : undefined
            }
          />
          <SettingsRow
            label="Terms of service"
            disabled={!LEGAL_LINKS_ENABLED}
            chevron={LEGAL_LINKS_ENABLED}
            trailing={LEGAL_LINKS_ENABLED ? undefined : <ComingSoonLabel />}
            accessibilityLabel={LEGAL_LINKS_ENABLED ? undefined : 'Terms of service — coming soon'}
            onPress={
              LEGAL_LINKS_ENABLED ? () => openLegal(TERMS_URL, 'terms of service') : undefined
            }
          />
          {/* The hosted disclaimer document (B-270's Settings/About link — the
              onboarding acknowledgment's Settings counterpart). Same gate as the
              other legal rows so the three flip together. */}
          <SettingsRow
            label="Veterinary disclaimer"
            disabled={!LEGAL_LINKS_ENABLED}
            chevron={LEGAL_LINKS_ENABLED}
            trailing={LEGAL_LINKS_ENABLED ? undefined : <ComingSoonLabel />}
            accessibilityLabel={
              LEGAL_LINKS_ENABLED ? undefined : 'Veterinary disclaimer — coming soon'
            }
            onPress={
              LEGAL_LINKS_ENABLED
                ? () => openLegal(DISCLAIMER_URL, 'veterinary disclaimer')
                : undefined
            }
          />
          {/* Always-visible medical disclaimer (B-270). Neutral, never reassuring
              — clinical-guardrails: a "not a substitute for veterinary care" line. */}
          <View style={styles.disclaimer}>
            <Text style={styles.disclaimerText}>
              Culprit helps you track and share your pet’s health. It doesn’t diagnose, and
              it isn’t a substitute for professional veterinary care.
            </Text>
          </View>
        </Card>

        {/* ── Account actions (moved off the Pet tab, §4.3) ── */}
        <Card noPadding>
          <SettingsRow
            first
            label={signingOut ? 'Saving your latest entries…' : 'Sign out'}
            onPress={signingOut ? undefined : handleSignOut}
            disabled={signingOut}
          />
          {/* Delete account (B-039): destructive, routed to the type-to-confirm
              sheet — never demoted to Sign out's light alert. */}
          <SettingsRow
            label="Delete account"
            sublabel="Permanently deletes your account and all pet data"
            destructive
            onPress={() => setDeleteVisible(true)}
            accessibilityHint="Opens a confirmation where you type to confirm"
          />
        </Card>

        <Text style={styles.version}>Culprit v{formatAppVersion(APP_VERSION, APP_BUILD)}</Text>
        {/* The JS bundle (CUL-690). The line above names the installed binary and
            does not move on an OTA, so on its own it cannot answer "are these two
            devices running the same code?". Its own line, quieter than the brand
            line and abbreviated: this is a diagnostic an owner may read past, not
            something they are being told. */}
        <Text style={styles.jsBundle}>
          {formatJsBundle(JS_UPDATE_ID, JS_IS_EMBEDDED, JS_CHANNEL, { abbreviate: true })}
        </Text>
        {/* The layout the phone reports (CUL-2703): the window, the safe-area insets and
            where iOS stands its bars. Apple publishes no sizes for the Duo, so a device
            check reads them here, in each pose, instead of off a screenshot's pixels.
            The same quiet register as the bundle line above, and drawn only off a plain
            phone (a wide window, or a system bar on a side): an owner on any other
            iPhone never sees it. */}
        {showsLayoutReadout(layoutReadout) && (
          <Text style={styles.jsBundle} testID="settings-layout-readout">
            {formatLayoutReadout(layoutReadout)}
          </Text>
        )}

        <View style={styles.bottomPad} />
      </ScrollView>

      <DeleteAccountSheet
        visible={deleteVisible}
        petNames={pets.map((p) => p.name)}
        onClose={() => setDeleteVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorNeutralLight,
  },
  scroll: {
    padding: theme.space3,
    gap: theme.space2,
  },

  // ── Account ──
  accountCard: {
    padding: theme.space2,
    gap: theme.space1,
  },
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    minHeight: 44,
  },
  // The email + its change-via-support caption stack in one column beside the
  // avatar. This column carries the flex, so the email still ellipsizes and the
  // caption wraps within the card.
  identityText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spaceMicro,
  },
  identityEmail: {
    minWidth: 0,
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
  },
  accountDivider: {
    height: 1,
    backgroundColor: theme.colorBorder,
    marginVertical: theme.space1,
  },
  changePasswordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  changePasswordLabel: {
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  accountNote: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
    lineHeight: theme.lineHeightSM,
  },

  // ── Beta "N on" count (trailing note on the Preferences row) ──
  // Accent ink echoes the Beta pill's "active" register (mock's teal trail-note),
  // reading as a live-state cue rather than another muted nav label.
  betaCount: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    color: colorRoles.positive.textOnLight,
  },
  rowValue: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
  },

  // ── Medical disclaimer ──
  disclaimer: {
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
    backgroundColor: theme.colorSurfaceSubtle,
    paddingVertical: theme.space2,
    paddingHorizontal: theme.space2,
  },
  disclaimerText: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightBody,
  },

  // ── Version foot ──
  version: {
    textAlign: 'center',
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
    marginTop: theme.space1,
  },
  jsBundle: {
    textAlign: 'center',
    fontFamily: theme.fontBody,
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
  },
  bottomPad: {
    height: theme.space4,
  },
});
