// Typography — v1.2 "Linear Clean". Geist (body) + Newsreader (display).
// Families are loaded + registered in lib/fonts.ts and gated at the app entry
// point (app/_layout.tsx) so no text renders before the faces resolve. Each
// weight is a distinct family because RN does not synthesize weights for custom
// fonts; fontBodyMedium/Semibold map the weight tokens to the loaded faces.
// Geist is the app-wide body face (CUL-364): ThemedText derives the family from
// the style's fontWeight; fontDisplay carries the display headlines.
export const theme = {
  fontBody: 'Geist',
  fontBodyMedium: 'Geist-Medium',
  fontBodySemibold: 'Geist-SemiBold',
  fontDisplay: 'Newsreader',

  // ── Type scale (sp) ───────────────────────────────────────────────────────
  textMicro: 9,  // micro badge/chip text ONLY (uppercase kind chips, the PDF tile badge)
                 // — below textXS, always uppercase + tracked; not for sentences (B-553)
  textXS: 11,    // zone labels, metadata, badge text
  textTabLabelTight: 10, // the pet tab's SECOND ladder rung ONLY (CUL-599 / app-polish
                 // spec §1 D2: full name @textXS → @this → the word "Pet"). Deliberately
                 // not a general scale step — nothing else in the app renders at 10.
  textSM: 13,    // captions, secondary detail
  textMD: 15,    // body, list items, buttons
  textLG: 17,    // modal headers, subheadings — and the Home header's pet name (CUL-600)
  textHeaderNameTight: 16, // the Home header name's SECOND ladder rung ONLY (CUL-600 /
                 // app-polish spec §2 DP-2: name @textLG → @this → tail-ellipsis).
                 // Deliberately not a general scale step, like textTabLabelTight above.
  textXL: 22,    // page headings (in-screen section headers)
  textPageTitle: 24, // tab page titles (History, Foods) — sits between textXL/text2XL
  text2XL: 28,   // display (pet name, hero number)
  textEntryNumber: 52, // the number typed on the weight sheet ONLY (CUL-3352, the ratified
                 // round 1 frame). Deliberately not a general scale step.
  textSignal: 26, // AI Signal headline (display face) — consumed by PR 2
  lineHeightSignal: 34, // AI Signal headline leading (26 × ~1.3, per type-signal preview)
  lineHeightBody: 22, // body/paragraph leading — app-wide default for multi-line copy
  lineHeightSM: 18, // caption/compact-row leading (textSM × ~1.35) — e.g. the cross-pet banner
  lineHeightXS: 16, // XS-note leading (textXS × ~1.45) — the metric-card note lines (B-193)
  // The rest of the line height scale (CUL-1897 D3, ruled (a) 2026-10-23). One rung per
  // type size that had none, each the value call sites were already computing by hand
  // (the audit, CUL-1893, found ~40 `theme.textSM * 1.45`-style sites), so a screen pass
  // moves a site onto its rung without moving a pixel more than a rounding.
  lineHeightMicro: 12, // textMicro badge text (9 × ~1.33)
  lineHeightSMLoose: 19, // a multi-line caption paragraph (textSM × 1.45 = 18.85, typed 18 times)
  lineHeightLG: 24, // textLG subheadings (17 × ~1.4; `lineHeightBody + 2` by hand)
  lineHeightXL: 28, // textXL page headings (22 × ~1.3)

  // ── Font weights ──────────────────────────────────────────────────────────
  weightRegular: '400' as const,
  weightMedium: '500' as const,
  weightSemibold: '600' as const,

  // Keep old names for compatibility with existing code
  fontWeightRegular: '400' as const,
  fontWeightMedium: '500' as const,

  // ── Letter spacing ────────────────────────────────────────────────────────
  trackingTight: -0.3,
  trackingNormal: 0,
  trackingWide: 0.4,
  trackingWidest: 0.8,   // zone labels, section labels

  // ── Colors (Design System v1.2 "Linear Clean") ────────────────────────────
  // One ACTION colour, indigo, and one meaning per hue: the hue table in the design
  // principles' Color section (v2.1, CUL-2145). A screen picks a colour by its job and
  // its ground through `colorRoles` below, never by hue. The raw hues stay exported
  // until CUL-1666's walk moves every call site onto a role.
  colorAccent: '#00C2A8',
  colorAccentSoft: '#86D9CC',     // mid teal — a calm, on-brand fill that is NOT a verdict
                                  // (e.g. the treats segment of the Meals & treats card)
  colorAccentLight: '#E0FBF7',    // tinted surface behind accent elements
  colorAccentInk: '#0B7B6C',      // darkened teal for a MARK on colorAccentLight
                                  // (the widget's ✓ on its tinted row). Teal at
                                  // full strength fails contrast on its own tint;
                                  // this is the same accent, not a second one, so
                                  // the "one accent" rule holds. Added for the
                                  // widget (W5), which cannot import this file —
                                  // the value lives here so it is reviewed and
                                  // reusable rather than invented at the call site.
  // The CHOSEN-CHIP pair (CUL-871 / N-4a; daily-look spec §3.1a R15/R16). The filter
  // chip's accent treatment "carried two steps further and, since round 4, a fifth
  // louder" — a deeper wash than colorAccentLight, and its own ink.
  //
  // The ink is NOT a fifth accent for the palette's sake: it exists because the
  // deeper wash breaks the pair above it. `colorAccentInk` measures 4.40:1 on this
  // wash — under AA for the 13px chip label — where it clears 4.75:1 on
  // colorAccentLight. Both halves are pinned in theme.contrast.test.ts, the failing
  // one included, so "simplify the selected chip back to colorAccentInk" is a red
  // build rather than a tidy-looking diff. Same accent, one notch darker; the
  // one-accent rule holds exactly as it does for colorAccentInk.
  colorAccentWashDeep: '#CDF5EC',      // the chosen chip's ground
  colorAccentInkSelected: '#08685B',   // its label AND its check, at full opacity —
                                       // never a tint of itself (a 75% mark on this
                                       // wash lands back under the floor)
  // The accent as a NON-TEXT mark on white (CUL-1165; History v2 spec §3.4, §5.7): the
  // day mark's logged line, whole or broken, on the Patterns month and History's week
  // strip. A glyph clears 3:1 (WCAG 1.4.11), not the 4.5:1 text floor, so it sits between
  // the brand teal and the ink: colorAccent is 2.26:1 on white and the line it replaced,
  // colorAccentSoft, 1.64:1, both too faint to tell a broken line from a whole one.
  // 3.27:1 on colorSurface, the round-5 mock's own value. Same accent, one notch darker;
  // never a text colour (text on white takes colorAccentInk). Both halves are pinned in
  // theme.contrast.test.ts.
  colorAccentGlyph: '#0FA08B',
  // The ACTION colour on light grounds (CUL-2145 R1, PM 2026-10-23; G4 (C) of CUL-1279,
  // 2026-10-03: indigo is the action, teal a good fact). One step lighter than the FAB
  // disc (colorBrandNightElevated), which at link size reads as black body text: 9.42:1
  // on white, so it clears text AA with room. Reached through `colorRoles.action` and
  // `colorRoles.selected`, never by name, so the migration can find every site.
  colorAction: '#3F35A0',

  // Neutrals
  colorNeutralDark: '#0A0A0A',
  colorNeutralMid: '#262626',
  colorNeutralLight: '#FAFAFA',
  colorSurface: '#FFFFFF',
  colorSurfaceSubtle: '#F5F5F5',  // elevated inner surfaces

  // Text
  colorTextPrimary: '#0A0A0A',
  colorTextSecondary: '#525252',
  colorTextTertiary: '#737373',
  colorTextDisabled: '#A3A3A3',
  colorTextOnDark: '#FFFFFF',                 // text/icons on a dark button or photo scrim
  colorTextOnDarkMuted: 'rgba(255,255,255,0.92)', // secondary text on a dark scrim
  colorTextOnDarkSecondary: '#B4B8B4',        // dimmer body/label text on a solid dark surface
  colorScrimDark: 'rgba(0,0,0,0.55)',         // gradient/overlay scrim over a photo hero

  // ── On-dark surface scale (B-066 / B-129 tokenization; B-646 rationalization) ─
  // Every value below shipped first as an inline literal on a KNOWN dark surface —
  // the meal/med completion cards, the fullscreen photo viewer, dark-filled
  // selected chips/items, the pet-photo overlay. B-066/B-129 (#540) moved them into
  // the theme verbatim; B-646 then COLLAPSED the near-duplicate steps that sweep had
  // preserved: the three "secondary" text alphas (0.65 / 0.70 / 0.75) onto one
  // colorTextOnDarkSubtle, and the three divider alphas (0.10 / 0.12 / 0.15) onto one
  // colorDividerOnDark. Those splits were drift, not intent — at StyleSheet.hairlineWidth
  // 0.10/0.12/0.15 are indistinguishable, and the meal vs medication completion cards
  // (built as twins) had disagreed 0.75/0.12 vs 0.70/0.10 on the same roles. A
  // subordinate row keeps its quiet from a dimmer label + tighter spacing + position,
  // not a hairline no one can see. Reusable chips that must blend over an UNKNOWN dark
  // parent keep their translucent literals ON PURPOSE (B-168) and are absent here.
  // colorTextOnDarkSecondary (#B4B8B4, above) is the SOLID-surface sibling of these
  // translucent-white text tokens.
  //
  // White text on a solid dark card, descending prominence:
  colorTextOnDarkSubtle: 'rgba(255,255,255,0.7)',   // secondary label / row / detail / caption
  colorTextOnDarkFaint: 'rgba(255,255,255,0.55)',   // faintest line / inactive dot
  // White hairlines + fills on a solid dark card:
  colorDividerOnDark: 'rgba(255,255,255,0.15)',     // divider between card rows; also the photo-viewer secondary-button fill
  colorFillOnDark: 'rgba(255,255,255,0.06)',        // subtle raised fill (the check badge)
  colorDotOnDarkInactive: 'rgba(255,255,255,0.4)',  // inactive page dot on a photo
  // Black overlays/scrims (role-named — colorScrimDark 0.55 stays the photo hero):
  colorScrimPhoto: 'rgba(0,0,0,0.45)',    // pet-photo "change photo" overlay
  colorScrimBackdrop: 'rgba(0,0,0,0.4)',  // completion-card time-edit sheet backdrop

  // Dark premium/marketing surfaces. The onboarding paywall (B-251 PR 10) is the
  // first full solid dark screen (a premium feel leans dark). These are solid
  // surface fills — distinct from colorScrimDark, which is a translucent overlay
  // over a photo. colorTextOnDark (#FFF) + colorTextOnDarkSecondary + colorAccent
  // cover the type and accent marks on top of them.
  colorSurfaceDark: '#101312',                // the dark canvas of a premium surface
  colorSurfaceDarkElevated: '#16201E',        // an elevated tile/card on the dark canvas
  colorBorderOnDark: '#33383A',               // solid hairline on a solid dark surface (paywall tiles)

  // Brand "night" — the Culprit world/ground colour (B-275 palette half; Moon &
  // Signal icon field). This is a WORLD colour, not an accent: it is only ever a
  // ground/backdrop (icon field, marketing heroes, dark brand surfaces) — never a
  // tappable/interactive fill. The action colour is a separate token (colorAction,
  // reached through colorRoles.action): in-app brand spec §1 rule 3, rewritten for
  // CUL-1279's G4 = C (2026-10-25), makes indigo the action on light grounds,
  // moonlight the action on night, and teal a good fact, never a control.
  //
  // The FAB's disc (CUL-322, D3 = C, PM-ruled 2026-09-26) is colorBrandNightElevated,
  // a darker indigo than colorAction, with a white plus since CUL-1626 (2026-10-06);
  // the rewritten rule 3 folds it in as an action rather than an exception.
  //
  // Two dark tokens, two distinct roles (the colorSurfaceDark reconciliation —
  // resolved: KEEP BOTH): colorBrandNight is the indigo *brand* night (Culprit's
  // identity ground); colorSurfaceDark #101312 stays the *neutral* near-black
  // photo/premium canvas (paywall, photo viewer). Not repointed — a repoint would
  // need on-device dark-surface QA and buys nothing here (indigo is additive).
  colorBrandNight: '#13112E',                 // midnight-indigo brand/night ground
  colorBrandNightElevated: '#251F57',         // cards/depth on the brand night

  // ── Night-surface tokens (Culprit in-app brand alignment — B-284 PR N1) ────
  // Additive only. These paint text/safety/hairline/gradient/starfield onto the
  // night grounds (colorBrandNight / colorBrandNightElevated) that appear where
  // the app is *working on the pet's behalf* (Landing, loading, the night moment,
  // the Signal card's night variant — spec §1.2 the register rule). No component
  // repoints in this PR — capture & records stay the shipped light system.
  //
  // THE ACTION RULE (spec §1 rule 3, rewritten 2026-10-25 for CUL-1279's G4 = C): on a
  // night ground the action is colorMoonlight (colorRoles.action.onNight), since indigo
  // cannot show on the indigo night; teal is a good fact, never a control. Every other
  // token below is a world/ground colour — text, safety rail, hairline, gradient stop,
  // or starfield — never an interactive fill. Red keeps its shipped meanings (symptom /
  // destructive); colorEventSymptomOnNight is the night-ground sibling of the
  // shipped colorDestructiveOnDark, never decorative.
  //
  // CONTRAST RECEIPTS — WCAG relative-luminance ratios of each text token on the
  // primary ground colorBrandNight #13112E (verified, not asserted):
  //   colorMoonlight            15.80:1  (AAA)
  //   colorTextOnNight          15.40:1  (AAA)
  //   colorTextOnNightMuted      7.57:1  (AAA)
  //   colorEventSymptomOnNight   6.80:1  (AA / AAA-large)
  //   colorTextOnNightFaint      3.79:1  (AA-large ONLY — hence large/secondary use)
  colorEventSymptomOnNight: '#FB7185',        // safety rail/tag on night grounds (6.8:1)
  // Night-ground sibling of colorEventMedication (the slate-blue med tint), for the
  // med node on the day-spine and the med strip on night grounds (daily-recap
  // DR-1/DR-4). Lightened from the #5B7A9E day tint so it holds on the dark indigo.
  // Graphical (dot/glyph) use is the primary role, but it clears AA as text too —
  // verified, not asserted, on both night grounds:
  //   on colorBrandNight #13112E          7.91:1  (AAA)
  //   on colorBrandNightElevated #251F57  6.43:1  (AA / AAA-large)
  colorEventMedicationOnNight: '#93ADCB',
  colorTextOnNight: '#ECEAF6',                // primary text on night grounds (15.4:1)
  colorTextOnNightMuted: '#A6A2CE',           // secondary text on night grounds (7.6:1)
  colorTextOnNightFaint: '#706BA6',           // metadata/sample lines — large/secondary only (3.8:1)
  colorMoonlight: '#F2EEE4',                  // crescent fill + display headlines on night (15.8:1)
  // Lightened decorative teal for small-caps labels/eyebrows on night grounds (the
  // recap's "Evening summary" eyebrow, DR-4). NOT the bright teal: colorAccent stays
  // off decorative labels, so a decorative teal label uses this "world colour" instead — lightened from #00C2A8 the same way
  // colorEventMedicationOnNight is lightened from its day tint, so it reads luminous on
  // the dark indigo. On colorBrandNight #13112E: 10.42:1 (AAA).
  colorMoonlitTeal: '#4FD8C4',
  colorBorderOnNight: 'rgba(196,190,255,0.16)', // hairlines/dividers on night grounds
  colorFirstLight: '#B9B0E4',                 // the opening's wash on Home as the night lifts (CUL-3345)
  colorAuroraViolet: '#221C56',               // hero radial glow stop 1
  colorAuroraIndigo: '#191449',               // hero radial glow stop 2
  colorAuroraTeal: 'rgba(0,194,168,0.10)',    // restrained teal radial near the Signal dot
  colorStar: 'rgba(255,255,255,0.45)',        // starfield dot base (per-dot opacity varies 0.28–0.55)
  // The night watermark (CUL-2224): the lavender of colorBorderOnNight at full strength,
  // because NightWatermark's own gradient sets how faint it is. Decorative, never text.
  colorWatermarkOnNight: '#C4BEFF',
  // SVG mask luminance: white keeps what the mask covers, black cuts it away. Not
  // colours anyone sees, so they sit apart from the palette.
  colorMaskKeep: '#FFFFFF',
  colorMaskCut: '#000000',

  // CulpritMark (B-284 PR N2, §3) — the crescent's LIGHT-ground fill. Additive:
  // the N1 block above covers night-ground tokens only; this is the one light-side
  // companion the mark needs. Deep indigo, not colorTextPrimary, so the glyph
  // reads as the same brand mark on both grounds rather than inheriting whatever
  // the surrounding text colour happens to be.
  colorCulpritCrescentOnLight: '#211E4E',

  // WhorlSpinner (B-284 PR N3, §5) — the day-ground ridge lavender. The spinner's
  // DAY palette is "teal + indigo-lavender": teal (colorAccent) alternates with this
  // soft lavender on light content surfaces. Same value as colorTextOnNightMuted (a
  // WORLD lavender), named separately for its role. Never interactive (§1 rule 3: indigo
  // and moonlight act, teal states a good fact); the night-ground palette reuses
  // colorAccent + colorMoonlight and needs no token.
  colorWhorlRidgeDay: '#A6A2CE',

  // Borders
  colorBorder: '#EAEAEA',
  colorBorderStrong: '#D4D4D4',

  // Event semantic colors
  colorEventSymptom: '#F43F5E',
  colorEventSymptomLight: '#FFE4E6',
  // The deep rose ink for a small-caps label ON colorEventSymptomLight (the widget
  // symptom tile's category label, round-7 mock). Single-sourced here so the
  // widget's inlined-palette hex has a real token behind it and a future rose-on-
  // rose-light label reuses the same value rather than reinventing it.
  colorEventSymptomInk: '#9F1239',
  // Calm safety-surface border — a mid-tone between symptom and symptom-light, for
  // a tinted safety container that needs definition without alarm (the cross-pet
  // safety banner, multi-pet §4 / mock A3). Softer than colorEventSymptom so the
  // banner reads "worth a look", never "alarm".
  colorEventSymptomBorder: '#FBCFD6',
  colorEventMeal: '#00C2A8',
  colorEventMealLight: '#E0FBF7',
  // Medication category tint (B-311) — the third event-category hue, alongside
  // symptom-rose and meal-teal. First consumed by the Calendar v3 day drill-in
  // (DayEventsSheet), where a med row previously fell back to the neutral fg-2.
  // A muted slate-blue: its own hue family, so a med row reads distinctly from a
  // symptom (rose) or a meal (teal) at a glance. Deliberately NOT indigo/violet —
  // indigo is the action colour (principles v2.1 hue table, CUL-2145), so a med tint
  // in that family would read as tappable (this is why the N5b mock's #EEF0FF/#5B63C4
  // indigo chip was rejected). NOT teal — teal is a good fact; NOT rose — rose is the
  // safety/symptom colour. This is a
  // category identity tint, never a verdict (medication is not a "warning" — no
  // amber/red). Contrast on this glyph (WCAG graphical target 3:1): 4.45:1 on
  // #FFFFFF, 4.08:1 on colorSurfaceSubtle #F5F5F5, 4.23:1 on colorNeutralLight
  // #FAFAFA — more legible than the shipped meal-teal glyph (~2.3:1 on white).
  // colorEventMedicationLight is the very-light circle companion (twin of
  // colorEventSymptomLight / colorEventMealLight) for surfaces that tint the circle
  // behind the glyph (the Today strip); the drill-in uses a uniform subtle grey
  // circle and consumes only the glyph tint.
  colorEventMedication: '#5B7A9E',
  colorEventMedicationLight: '#EAF0F7',
  // Darkened slate-blue for TEXT on colorEventMedicationLight — the twin of
  // colorAccentInk (on accent-light) and colorEventSymptomInk (on symptom-light).
  // colorEventMedication (#5B7A9E) is a graphical/glyph tint (~3:1 targets) and only
  // reaches ~3.9:1 on the #EAF0F7 wash, short of AA for a text label; this ink is
  // 6.3:1 on that wash, so the med family gets a readable text-on-tint for a pill/
  // chip (first consumer: the B-140 "No end recorded" past-medication pill).
  colorEventMedicationInk: '#3D5875',
  colorChartEmpty: '#F0F0F0',
  // The idle mark for an un-logged coverage pip / a trial-day gap dot (widget
  // ground band, round-7 mock) — a mid-grey that reads "nothing here yet" without
  // the weight of a filled state. Single-sourced for the same reason as
  // colorEventSymptomInk (the widget inlines its palette but cannot import it).
  colorTickIdle: '#C9C9C9',

  // Destructive — surface-aware. colorDestructive is tuned for light surfaces;
  // colorDestructiveOnDark is the known-good red for the black photo-viewer
  // backdrop, where #DC2626 reads muddy (see migration plan §3.4).
  colorDestructive: '#DC2626',
  colorDestructiveOnDark: '#ff6b6b',
  // Destructive tint pair for a "danger" banner (fill + hairline), matched in
  // intensity to the colorEventSymptom{Light,Border} safety-banner pair so a
  // system-state warning reads as prominent without a solid-red alarm (B-661 PR 3).
  colorDestructiveLight: '#FEE2E2',   // red-100 tint — danger-banner fill
  colorDestructiveBorder: '#FCA5A5',  // red-300 — danger-banner hairline
  // Text ink on that fill (CUL-2151, the CUL-578 ink pattern): colorDestructive is
  // 3.95:1 on colorDestructiveLight, under text AA; red-700 is 5.30:1 there and stays
  // in the same red, so the banner's label reads without changing what it says.
  colorDestructiveInk: '#B91C1C',

  // ── Attention (amber) — light-surface "heads-up", NOT a danger state ─────────
  // The Tier-2 register (multi-protein D7): a factual heads-up whose claim-strength
  // is matched to what the record actually knows — a label tension, not harm — so
  // it is deliberately amber, never the rose "danger" pair above (the same call the
  // PM made on B-693's log-time trial-list heads-up, which uses this register on the
  // completion card's panel). First consumed by the B-704 §6 day-0 trial-protein
  // mismatch heads-up.
  // No icon, no colour-only meaning: the copy carries the fact in words, so the
  // panel survives a greyscale screenshot. Ink contrast 7.3:1 on the fill (WCAG AA).
  colorAttentionInk: '#6B4A0E',    // text ink on the wash
  colorAttentionLight: '#FDF3DC',  // amber-50 wash — panel fill
  colorAttentionBorder: '#F2DFB3', // amber hairline
  // CUL-1691 PR 1 — the completion card's trial panel's 3pt rail. Not colorMomentGlow:
  // the bright gold is 1.51:1 on the wash and vanishes; this ochre clears the 3:1
  // non-text target on colorAttentionLight (3.30:1, pinned in theme.contrast.test.ts).
  colorAttentionRail: '#B7791F',

  // Modal scrim — one value for every bottom-sheet/confirm overlay so stacked
  // surfaces dim identically (switcher sheet, archive confirm, the log sheet). Since
  // CUL-1642 (D2, PM 2026-10-07) it is the FAB menu's veil too, so the fan hands its
  // veil to the log sheet with no visible change; the indigo `colorScrimNight` the
  // fan wore since CUL-322 is gone. A ground, never a fill.
  colorScrim: 'rgba(10, 10, 10, 0.35)',

  // Completion "moment" — consumed by PR 4 (gold ring in app/log.tsx).
  colorMomentGlow: '#FBBF24',
  colorMomentConfirm: '#00C2A8',
  // CUL-601 (§4) — the moment-gold's tinted SURFACE, the light-ground sibling of
  // colorMomentGlow. Used as the warm half of the arrival sweep's gradient (teal into
  // a breath of gold, across the Signal card's paper). Deliberately not
  // colorAttentionLight, which is the same family of hue and an entirely different
  // register: that one is the amber warning wash, and a celebratory sweep borrowing
  // the attention token is how a future reader learns the wrong thing about both.
  colorMomentGlowLight: '#FDF6E3',

  // ── Spacing — 8pt grid ────────────────────────────────────────────────────
  // Sub-grid micro-gap (2pt): the typographic space between a label and the
  // sub-label that hugs it (section title → hint line). Deliberately below the
  // 8pt layout grid — it's type leading, not layout rhythm.
  spaceMicro: 2,
  // 4pt inline gap — the icon↔text micro-gap on the metric/weight cards. Sits
  // between the 2pt type sub-grid (spaceMicro) and the 8pt layout grid, which
  // had nothing at 4 (B-193). Half of space1.
  space0_5: 4,
  // 6 and 12 (CUL-1897 D3, ruled (a) 2026-10-23): the two values the code reached for
  // most off the 8pt grid (12 ×53, 6 ×45 in the audit, CUL-1893). A grid nobody follows
  // protects nothing, so the half steps join it rather than ~100 sites being bent to
  // 4/8/16. Not a licence for 10 or 14: those still move to a rung.
  space0_75: 6,
  space1: 8,
  space1_5: 12,
  space2: 16,
  space3: 24,
  space4: 32,
  space5: 48,
  space6: 64,

  // ── Layout classes (CUL-2237) ─────────────────────────────────────────────
  // Width BANDS, never device names: Apple has not published the Duo's point sizes, and a
  // split view can hand the app any width. Compact is every iPhone and the folded Duo,
  // regular the unfolded Duo. The column caps screen content at regular, so the phone
  // layout reads as a phone layout on the wide canvas; at compact it is the window.
  layoutRegularMinWidth: 600,
  layoutShortMaxHeight: 700,
  layoutColumnMaxWidth: 560,
  // What a piece inside the column may grow to at regular (CUL-2238), so it rearranges
  // rather than stretching. A day square stays near the largest phone's; a photo tile near
  // a phone's; a capture frame is never taller than this share of the window.
  layoutDayCellMax: 56,
  layoutTileMax: 120,
  layoutCompareLabelMax: 160,
  layoutFrameMaxHeightRatio: 0.5,
  // A screen with a layout of its own at regular (CUL-2239, Home) steps out of the column
  // to what is left between the window's sides, up to this: two phone-width columns and
  // their gutters, never wider. It splits only where two columns each as wide as the
  // reference phone's content (390 less the feed's 24pt padding each side, 342) fit with
  // the feed's padding and gap (3 × 24): 756. The line was 616, two columns of the
  // NARROWEST phone's content, set when the unfolded Duo was taken to be 626pt wide and
  // 546 beside a rail. Measured it is 669 with a bottom bar (CUL-2703), which 616 would
  // split into two 298pt columns: upright stays one column, on its side (867) splits.
  layoutCanvasMaxWidth: 1120,
  layoutSplitMinWidth: 756,
  // The strip iOS stands its bars in on a Duo, folded, on its side and in Split View: the
  // least a side holding the system's vertical bar is ever inset by (Expo's SDK 58 guide;
  // Apple publishes no number). A reported inset wider than this wins (CUL-2703).
  layoutSystemBarMinWidth: 84,

  // ── Hit target ────────────────────────────────────────────────────────────
  // The 44pt minimum touch target (Apple HIG; CUL-658, CUL-1897 D3). `minHeight: 44`
  // was hand typed ~180 times. A box's floor, not a spacing step: never add it to a gap.
  hitTarget: 44,

  // ── Rail ──────────────────────────────────────────────────────────────────
  // The coloured rule down a card's left edge (the Signal, the per-incident read, the
  // day spine) and the wait silhouette standing in for it. One width, so a skeleton
  // never draws a rail the card it stands for does not (CUL-1900).
  railWidth: 3,

  // ── Border radius ─────────────────────────────────────────────────────────
  radiusXS: 4,
  radiusSmall: 8,
  radiusMedium: 16,
  radiusLarge: 24,
  radiusFull: 999,

  // ── Opacity ──────────────────────────────────────────────────────────────
  // The disabled/dimmed treatment — one decision, not a copied literal (B-641).
  // Applies to a control that exists but can't be used right now (an unfilled
  // form's save button, a chip mid-write). Not for hierarchy: de-emphasized but
  // *live* text uses the colorText* scale, never opacity.
  opacityDisabled: 0.4,

  // ── Motion ───────────────────────────────────────────────────────────────
  durationFast: 150,
  durationMedium: 250,
  durationSlow: 400,
  easingDefault: 'ease-out',
} as const;

// Colour ROLES (CUL-2145, row 1 of CUL-1898's D4, ruled (a) 2026-10-23). Each role names
// a JOB and the GROUND it sits on, and resolves to a theme token above: the only new
// value is colorAction. A call site asks for `colorRoles.positive.glyphOnLight`, not for
// the teal, so whether a mark is readable where it sits is decided once, here, and
// pinned in theme.contrast.test.ts, which fails on any role without a pin. The walks
// (CUL-1666, CUL-2178, CUL-2161) moved the sites onto them, and guards/colourRoles.test.ts
// keeps the raw teal from coming back.
//
// The hue table these encode is the principles' Color section (v2.1). Concern (the rose)
// is the safety register: a concern role may keep or raise its contrast, never lower it,
// and the test pins today's ratio as its floor.
export const colorRoles = {
  // What the owner can tap or change: a link, a chevron, a switch, a save.
  action: {
    onLight: theme.colorAction,
    onNight: theme.colorMoonlight,        // R3: indigo cannot show on the indigo night
    labelOnFill: theme.colorTextOnDark,   // the label on a solid action fill
    // A solid action on a light ground: a round send or add button, the dot that
    // invites a tap (CUL-2178, C2 of CUL-1279's round). The same indigo as onLight,
    // named for its job so a fill site never borrows the text leaf.
    fill: theme.colorAction,
    // The label on the moonlight action fill, a button on a night ground (CUL-2200, C3):
    // the night itself, so the button reads as a cut-out of the ground it sits on.
    labelOnNightFill: theme.colorBrandNight,
  },
  // The Culprit mark itself, a logo and so outside the contrast floor (WCAG 1.4.11): the
  // dot beside the moon in the opening (CUL-3345). Never a control and never a fact.
  brand: {
    markDot: theme.colorAccent,
  },
  // A good fact: a meal eaten, a dose given, a clean day.
  positive: {
    glyphOnLight: theme.colorAccentGlyph,
    textOnLight: theme.colorAccentInk,
    // A good fact drawn as a solid fill on white: a bar, a dot, a rail (CUL-2178).
    fillOnLight: theme.colorAccentGlyph,
    // A good fact filling a grey track (colorChartEmpty), as a progress bar does. The
    // glyph teal is 2.87:1 there, under 3:1, so the track takes the ink (4.53:1).
    fillOnTrack: theme.colorAccentInk,
    // A good fact as a solid fill under a white label or mark: the Given adherence chip,
    // a saved visit's check disc (CUL-2201). The ink, since white on the glyph teal is
    // under 4.5:1; the label is action.labelOnFill's white.
    fillUnderLabel: theme.colorAccentInk,
    wash: theme.colorAccentLight,
    onNight: theme.colorMoonlitTeal,
  },
  // A chosen chip, row or option (R2: choosing is acting, so indigo). The wash is the
  // night text token reused as a light ground; it barely lifts off white (1.19:1), so
  // the edge carries the state and the label states it in words.
  selected: {
    ground: theme.colorTextOnNight,
    ink: theme.colorAction,
    edge: theme.colorAction,
  },
  // A symptom or a concern, and every safety surface.
  concern: {
    glyphOnLight: theme.colorEventSymptom,
    textOnLight: theme.colorEventSymptomInk,
    wash: theme.colorEventSymptomLight,
    onNight: theme.colorEventSymptomOnNight,
  },
  // A heads up, as strong as the record knows. Not danger.
  attention: {
    text: theme.colorAttentionInk,
    wash: theme.colorAttentionLight,
    rail: theme.colorAttentionRail,
  },
  medication: {
    glyphOnLight: theme.colorEventMedication,
    textOnLight: theme.colorEventMedicationInk,
    wash: theme.colorEventMedicationLight,
    onNight: theme.colorEventMedicationOnNight,
  },
  // onLight is for white grounds only: on its own banner wash (colorDestructiveLight)
  // the red is 3.95:1, under text AA, so a label on the wash takes textOnWash.
  destructive: {
    onLight: theme.colorDestructive,
    onDark: theme.colorDestructiveOnDark,
    textOnWash: theme.colorDestructiveInk,
  },
  text: {
    primaryOnLight: theme.colorTextPrimary,
    secondaryOnLight: theme.colorTextSecondary,
    primaryOnNight: theme.colorTextOnNight,
    mutedOnNight: theme.colorTextOnNightMuted,
  },
} as const;

// Named text styles (CUL-1897 scope 3): size, weight and line height decided once, as
// a set. Before these nothing paired them, so every style sheet re-chose a leading for
// its size (and 40 sites computed one). Body face only: ThemedText derives the Geist
// family from `fontWeight`, so `<ThemedText variant="caption">` renders the right face.
// The display face (Newsreader headlines) keeps its own styles. Colour is never part of
// a named style: the ground decides it (.claude/rules/ui.md, C-1).
export const textStyles = {
  micro: { fontSize: theme.textMicro, fontWeight: theme.weightSemibold, lineHeight: theme.lineHeightMicro },
  label: { fontSize: theme.textXS, fontWeight: theme.weightMedium, lineHeight: theme.lineHeightXS },
  note: { fontSize: theme.textXS, fontWeight: theme.weightRegular, lineHeight: theme.lineHeightXS },
  caption: { fontSize: theme.textSM, fontWeight: theme.weightRegular, lineHeight: theme.lineHeightSM },
  captionParagraph: { fontSize: theme.textSM, fontWeight: theme.weightRegular, lineHeight: theme.lineHeightSMLoose },
  body: { fontSize: theme.textMD, fontWeight: theme.weightRegular, lineHeight: theme.lineHeightBody },
  bodyStrong: { fontSize: theme.textMD, fontWeight: theme.weightMedium, lineHeight: theme.lineHeightBody },
  subheading: { fontSize: theme.textLG, fontWeight: theme.weightSemibold, lineHeight: theme.lineHeightLG },
  heading: { fontSize: theme.textXL, fontWeight: theme.weightSemibold, lineHeight: theme.lineHeightXL },
} as const;

export type TextStyleName = keyof typeof textStyles;

// Shadow tokens — defined outside `as const` so shadowOffset stays mutable,
// which is required by React Native's ViewStyle type.
export const shadows = {
  sm: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  md: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.10,
    shadowRadius: 10,
    elevation: 4,
  },
  lg: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 18,
    elevation: 8,
  },
  // Home's one card surface (CUL-1525, G1 A; `docs/culprit-home-one-language-mockups.html`
  // §01's `.c.one`): softer and wider than `md`, so five cards on one screen read as one
  // ground rather than five lifted objects. The mock draws it as two layers; React Native
  // takes one, so this is their blend.
  card: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 2,
  },
  fab: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 4,
  },
};
