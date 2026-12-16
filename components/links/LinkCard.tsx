// One clip or link on a record (Links PR-04, CUL-3182; spec docs/nyx-links-requirements.md
// §4.1, §5.1, §5.3; mock round 5 §01, §04).
//
// ONE ANATOMY for every status: the mark, the name, where it lives and opens, the day added.
// The host card is the base; a thumbnail is ADDED above it only when a preview and its
// cached image are in hand, and it never moves a button. Every card has a visible ⋯ at the
// tap floor (WBC-1), and the menu's actions are also the card's accessibility actions.
//
// THE CARD DEVELOPS (§5.3, criterion 14): when `develop` is set (this session added the
// link and its read moved `pending` → `ok` on screen), the thumbnail fades up through the
// host card once, at most 500 ms, on the fold's own numbers (C-30), a crossfade with no
// travel under Reduce Motion. Focus never moves. A card that already had its thumbnail on
// open renders it still.

import { useEffect, useRef } from 'react';
import { Animated, Easing, Image, Pressable, StyleSheet, View } from 'react-native';

import { colorRoles, textStyles, theme } from '../../constants/theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { cardAccessibilityLabel, PAGE_TITLE_LEAD, type LinkCardModel, type MenuRow } from '../../lib/linkCards';
import { FOLD_MOTION } from '../motion/foldMotion';
import { Tick } from '../surfaces/waits/Tick';
import { ThemedText } from '../ui/ThemedText';

/** The thumbnail's height above the host card. */
const THUMB_HEIGHT = theme.space6 * 2;
/** The develop's rise, in points; none under Reduce Motion. */
const DEVELOP_RISE = theme.space1;

interface Props {
  card: LinkCardModel;
  /** The cached thumbnail, when the rich card is on and this phone holds one. */
  thumbUri: string | null;
  /** Play the develop once as the thumbnail lands (§5.3). */
  develop: boolean;
  /** A read is in flight for this card, in this session: the tick. */
  reading: boolean;
  menuRows: MenuRow[];
  onPress: () => void;
  onMenu: () => void;
  onMenuAction: (key: MenuRow['key']) => void;
  onNameIt: () => void;
}

export function LinkCard({
  card, thumbUri, develop, reading, menuRows, onPress, onMenu, onMenuAction, onNameIt,
}: Props) {
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(develop && thumbUri ? 0 : 1)).current;
  const rise = useRef(new Animated.Value(develop && thumbUri && !reduced ? DEVELOP_RISE : 0)).current;
  const played = useRef(!develop);

  useEffect(() => {
    if (!thumbUri) return;
    if (played.current) {
      opacity.setValue(1);
      rise.setValue(0);
      return;
    }
    played.current = true;
    opacity.setValue(0);
    rise.setValue(reduced ? 0 : DEVELOP_RISE);
    const fade = Animated.timing(opacity, {
      toValue: 1, duration: FOLD_MOTION.openMs, easing: Easing.inOut(Easing.quad), useNativeDriver: true,
    });
    const anim = reduced
      ? fade
      : Animated.parallel([
          fade,
          Animated.timing(rise, {
            toValue: 0, duration: FOLD_MOTION.landMs, easing: Easing.out(Easing.cubic), useNativeDriver: true,
          }),
        ]);
    anim.start();
    return () => anim.stop();
  }, [thumbUri, reduced, opacity, rise]);

  const isLink = card.kind === 'link';
  const showNameIt = !card.named;

  return (
    <View style={styles.card} testID={`link-card-${card.id}`}>
      {thumbUri ? (
        <Animated.View style={[styles.thumbWrap, { opacity, transform: [{ translateY: rise }] }]}>
          <Image
            source={{ uri: thumbUri }}
            style={styles.thumb}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
            accessible={false}
            testID={`link-card-thumb-${card.id}`}
          />
        </Animated.View>
      ) : null}
      <View style={styles.row}>
        <Pressable
          style={styles.body}
          onPress={onPress}
          accessibilityRole={isLink ? 'link' : 'button'}
          accessibilityLabel={cardAccessibilityLabel(card)}
          accessibilityActions={menuRows.map((r) => ({ name: r.key, label: r.label }))}
          onAccessibilityAction={(e) => onMenuAction(e.nativeEvent.actionName as MenuRow['key'])}
          testID={`link-card-open-${card.id}`}
        >
          <View style={isLink ? styles.mark : styles.markNeutral} accessible={false}>
            <ThemedText style={isLink ? styles.markText : styles.markTextNeutral}>
              {isLink ? card.mark : '▶'}
            </ThemedText>
          </View>
          <View style={styles.mid}>
            <ThemedText style={styles.name} numberOfLines={2}>{card.name}</ThemedText>
            <ThemedText style={styles.where} numberOfLines={1}>{card.whereLine}</ThemedText>
            {card.pageTitle ? (
              <ThemedText style={styles.pageTitle} numberOfLines={2} testID={`link-card-page-title-${card.id}`}>
                {`${PAGE_TITLE_LEAD} ${card.pageTitle}`}
              </ThemedText>
            ) : null}
            {card.addedLine ? <ThemedText style={styles.day}>{card.addedLine}</ThemedText> : null}
          </View>
        </Pressable>
        <View style={styles.trail}>
          <Tick working={reading} testID={`link-card-tick-${card.id}`} />
          <Pressable
            style={styles.more}
            onPress={onMenu}
            accessibilityRole="button"
            accessibilityLabel={`More for ${card.name}`}
            testID={`link-card-more-${card.id}`}
          >
            <ThemedText style={styles.moreText}>⋯</ThemedText>
          </Pressable>
        </View>
      </View>
      {showNameIt ? (
        <Pressable
          style={styles.nameIt}
          onPress={onNameIt}
          accessibilityRole="button"
          accessibilityLabel={`Name it. ${card.name}`}
          testID={`link-card-name-it-${card.id}`}
        >
          <ThemedText style={styles.nameItText}>Name it</ThemedText>
        </Pressable>
      ) : null}
    </View>
  );
}

const MARK = theme.space5 - theme.space1;

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colorSurface,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    overflow: 'hidden',
    marginBottom: theme.space1,
  },
  thumbWrap: {
    height: THUMB_HEIGHT,
    backgroundColor: theme.colorSurfaceSubtle,
  },
  thumb: {
    width: '100%',
    height: THUMB_HEIGHT,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  body: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: theme.space2,
    paddingLeft: theme.space2,
    minHeight: theme.hitTarget,
  },
  mark: {
    width: MARK,
    height: MARK,
    borderRadius: theme.radiusSmall,
    backgroundColor: colorRoles.medication.wash,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: theme.space2,
  },
  markNeutral: {
    width: MARK,
    height: MARK,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorSurfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: theme.space2,
  },
  markText: {
    ...textStyles.bodyStrong,
    color: colorRoles.medication.textOnLight,
  },
  markTextNeutral: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
  },
  mid: {
    flex: 1,
  },
  name: {
    ...textStyles.bodyStrong,
    color: theme.colorTextPrimary,
  },
  where: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
  },
  pageTitle: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
    marginTop: theme.space0_5,
  },
  day: {
    ...textStyles.note,
    color: theme.colorTextTertiary,
    marginTop: theme.space0_5,
  },
  trail: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: theme.space1,
    paddingRight: theme.space0_5,
  },
  more: {
    width: theme.hitTarget,
    height: theme.hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: {
    ...textStyles.subheading,
    color: theme.colorTextSecondary,
  },
  nameIt: {
    alignSelf: 'flex-start',
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    marginLeft: theme.space2 + MARK + theme.space2,
    marginTop: -theme.space1,
  },
  nameItText: {
    ...textStyles.caption,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
});
