import { View, Text, StyleSheet, TouchableOpacity, type LayoutChangeEvent } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { AskAnswerComponent } from './AskAnswerComponent';
import { AskChip } from './AskChip';
import { AskVisitBlock } from './AskVisitBlock';
import {
  resolveTapThrough,
  tapThroughLabel,
  tapThroughNeedsTrialWindow,
  type AskAnswerBody,
  type AskHistoryReach,
  type AskNav,
  type AskVisitQuote,
} from '../../lib/ask';
import { useAllowlistFlag } from '../../hooks/useAppConfig';
import { useHistoryTrialOffered } from '../../hooks/useHistoryTrialOffered';

// One assistant answer (mock §2–§4). Answer-first anatomy (D6), top to bottom:
//   1. safetyLead — a live engine SAFETY finding, relayed verbatim, LEADING the answer
//      as its own firm-but-calm card (§7.2 / Principle 3: safety always leads, never
//      dropped). Server-attached; the client only renders it.
//   2. the main card — a GENERAL-mode answer is visibly fenced ("General guidance — not
//      from {pet}'s record", §7.5); otherwise the Newsreader headline → supporting
//      detail → the app's own component (chart/list) → the provenance row (denominator +
//      window + tap-through to source).
//   3. follow-up chips — continue the conversation in-session (D8).
//
// Every numeral shown was built server-side from a tool result; this component never
// computes one. The tap-through is the D6 interaction the whole conversation lifetime is
// built to survive (D8) — it's just an in-app navigation, so the store keeps context.
//
// The tap-through is a registered door into History (`lib/historyDoors.ts`, HV-11): which
// windows History can reproduce exactly is `AskHistoryReach` (`lib/ask.test.ts`).
interface Props {
  body: AskAnswerBody;
  petName: string;
  /** Send a follow-up question (a tapped follow-up chip). `mayQuoteNotes`: AI wrote it while it
   *  could read notes (CUL-3456). Absent, no chips are drawn: Ask is switched off (CUL-3682). */
  onAsk?: (question: string, mayQuoteNotes: boolean) => void;
  /** Open a provenance tap-through target (resolved to a router nav descriptor). */
  onTapThrough: (nav: AskNav) => void;
  /** Open a visit quote's source (CUL-3033). Absent, the quotes still render. */
  onOpenVisitQuote?: (quote: AskVisitQuote) => void;
  /** Open a visit's summary from a call pointer (CUL-3064). Absent, the pointer still renders. */
  onOpenVisitSummary?: (visitId: string) => void;
  /** A call line from a visit with no summary opens that visit's page (CUL-3082). */
  onOpenVisitPage?: (visitId: string) => void;
  /** Where the card landed, for the screen that scrolls to it. */
  onLayout?: (e: LayoutChangeEvent) => void;
}

/** The relayed warning, verbatim, on its own surface. Drawn above an answer and above Ask's limit note.
 *  The `alert` role only labels it: neither platform speaks a new view for it, so `app/ask.tsx` does (CUL-3683). */
export function AskSafetyLead({ text }: { text: string }) {
  return (
    <View style={styles.safetyCard} accessibilityRole="alert">
      <Text style={styles.safetyText}>{text}</Text>
    </View>
  );
}

const NO_OPEN = () => undefined;

export function AskAnswerCard({ body, petName, onAsk, onTapThrough, onOpenVisitQuote = NO_OPEN, onOpenVisitSummary = NO_OPEN, onOpenVisitPage = NO_OPEN, onLayout }: Props) {
  const prov = body.provenance;
  const trialWindowOffered = useHistoryTrialOffered(tapThroughNeedsTrialWindow(prov?.tapThrough));
  const reach: AskHistoryReach = { trialWindowOffered, recordOpen: useAllowlistFlag('record') };
  const nav = resolveTapThrough(prov?.tapThrough, reach);
  const goLabel = tapThroughLabel(prov?.tapThrough, reach);

  return (
    <View style={styles.wrap} onLayout={onLayout}>
      {/* 1. Leading safety card — the relayed engine finding, VERBATIM, on its own calm
          safety surface above the answer (§7.2). No net-new label copy: the finding text
          is the engine's own validated string, and any eyebrow above a safety finding is
          safety-adjacent copy that gates on clinical-guardrails + Dr. Chen (§4, A7) — so
          the card leads with the finding itself, not a build-time label. */}
      {body.safetyLead ? <AskSafetyLead text={body.safetyLead} /> : null}

      {/* 2. The answer card. */}
      <View style={styles.card}>
        {body.generalMode ? (
          <Text style={styles.fence}>General guidance — not from {petName}'s record</Text>
        ) : null}

        {body.headline ? <Text style={styles.headline}>{body.headline}</Text> : null}
        {body.detail ? <Text style={styles.detail}>{body.detail}</Text> : null}

        {/* The photo read (A8) — DETERMINISTIC, server-built, present-only (never model
            prose, never "looks fine"). Its own calm inset line so the owner sees the read
            distinctly from the recall framing above, and the tap-through below opens the
            event where the photo (and the now-persisted read) live. */}
        {body.readLine ? (
          <View style={styles.readLine}>
            <Text style={styles.readLineText}>{body.readLine}</Text>
          </View>
        ) : null}

        {/* A visit's quotes and fixed lines (CUL-3033), server-drawn, each quote opening its
            source. Every line renders: a fixed line can be the only call instruction shown. */}
        {body.visit ? <AskVisitBlock block={body.visit} onOpenQuote={onOpenVisitQuote} onOpenSummary={onOpenVisitSummary} onOpenVisit={onOpenVisitPage} /> : null}

        {body.component ? <AskAnswerComponent descriptor={body.component} /> : null}

        {prov && (prov.denominator || goLabel) ? (
          <View style={styles.prov}>
            <Text style={styles.provText} numberOfLines={2}>
              {prov.denominator ?? prov.window ?? ''}
            </Text>
            {nav && goLabel ? (
              <TouchableOpacity
                onPress={() => onTapThrough(nav)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={goLabel}
              >
                <Text style={styles.provGo}>{goLabel} →</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* 3. Follow-up chips — continue in-session. */}
      {onAsk && body.followups.length > 0 ? (
        <View style={styles.followups}>
          {body.followups.map((f, i) => (
            <AskChip key={`${f}-${i}`} label={f} onPress={() => onAsk(f, body.notesReadable === true)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: theme.space2,
  },
  // Safety card — the calm safety register (rose border/tint, never a klaxon), mirroring
  // the cross-pet safety banner's tokens (colorEventSymptomBorder + symptom-light).
  safetyCard: {
    backgroundColor: theme.colorEventSymptomLight,
    borderWidth: 1,
    borderColor: theme.colorEventSymptomBorder,
    borderRadius: theme.radiusMedium,
    padding: theme.space2,
  },
  safetyText: {
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextPrimary,
  },
  card: {
    backgroundColor: theme.colorSurface,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    padding: theme.space3,
  },
  fence: {
    fontFamily: theme.fontBodySemibold,
    fontSize: theme.textXS,
    letterSpacing: theme.trackingWide,
    textTransform: 'uppercase',
    color: theme.colorTextTertiary,
    marginBottom: theme.space1,
  },
  // The Newsreader display face — the AI Signal's voice (D6 headline).
  headline: {
    fontFamily: theme.fontDisplay,
    fontSize: theme.textLG,
    lineHeight: 24,
    letterSpacing: theme.trackingTight,
    color: theme.colorTextPrimary,
  },
  detail: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextSecondary,
    marginTop: theme.space1,
  },
  // The photo-read line — a quiet inset surface (subtle ground + left rule), set apart from
  // the model's recall framing. Ink-token text; no accent, no safety-red (a red flag rides
  // the leading safety card, not here).
  readLine: {
    marginTop: theme.space2,
    paddingLeft: theme.space2,
    paddingVertical: theme.space1,
    borderLeftWidth: 2,
    borderLeftColor: theme.colorBorderStrong,
    backgroundColor: theme.colorSurfaceSubtle,
    borderTopRightRadius: theme.radiusXS,
    borderBottomRightRadius: theme.radiusXS,
  },
  readLineText: {
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextSecondary,
  },
  prov: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space2,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
    marginTop: theme.space2,
    paddingTop: theme.space2,
  },
  provText: {
    flex: 1,
    fontFamily: theme.fontBody,
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
  },
  provGo: {
    fontFamily: theme.fontBodySemibold,
    fontSize: theme.textSM,
    color: colorRoles.action.onLight,
  },
  followups: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space1,
  },
});
