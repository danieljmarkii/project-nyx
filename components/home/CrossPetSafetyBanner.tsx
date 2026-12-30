import { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { ThemedText } from '../ui/ThemedText';
import { ChevronRight } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { usePetStore } from '../../store/petStore';
import { noteSignalAnswered } from '../../store/openingStore';
import { useCrossPetSafetyBanner } from '../../hooks/useSignal';
import { PetAvatar } from '../pet/PetAvatar';

// Cross-pet safety breakthrough banner (multi-pet §4, mock A3). One calm banner
// ABOVE the Signal zone when ANOTHER (non-active, non-archived) pet has a safety
// finding cached, or a saved Signal that lost something that may have been one
// (CUL-3537) — it belongs to a different pet, so it must read as separate from
// the active pet's own Signal. Tap switches the active pet (B-076 makes every zone
// follow), landing one tap from that pet's full home. NOT dismissible — it clears
// when the finding clears, or a whole Signal lands (same as the Signal). It can
// ONLY escalate attention; by construction it never reassures (cache read — a
// stale/missing cache renders nothing, and absence of a banner is never an all-clear).
export function CrossPetSafetyBanner() {
  const banner = useCrossPetSafetyBanner();
  const selectPet = usePetStore((s) => s.selectPet);
  // The opening never keeps this waiting on the active pet, whose Signal or photo may be slow
  // to answer while this warning is ready (CUL-3360, CUL-3389).
  const activePetId = usePetStore((s) => s.activePet?.id ?? null);
  const warns = banner !== null;
  useEffect(() => {
    if (warns && activePetId) noteSignalAnswered(activePetId, true);
  }, [warns, activePetId]);
  if (!banner) return null;

  return (
    <Pressable
      onPress={() => selectPet(banner.petId)}
      accessibilityRole="button"
      accessibilityLabel={banner.text}
      accessibilityHint={`Switches to ${banner.petName}`}
      style={styles.banner}
    >
      <PetAvatar name={banner.petName} photoPath={banner.photoPath} size={26} />
      <ThemedText style={styles.text}>
        {/* The pet name renders bold (mock A3); the rest is the calm sentence.
            The span keeps its bare fontWeight: ThemedText maps it to Geist-SemiBold,
            and only the family is injected — size and colour still cascade from the
            sentence above it. text === lead + petName + rest by construction. */}
        {banner.lead}
        <ThemedText style={styles.petName}>{banner.petName}</ThemedText>
        {banner.rest}
      </ThemedText>
      <ChevronRight size={16} color={theme.colorTextTertiary} strokeWidth={2} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Tinted safety container, calm border — "worth a look", never alarm (mock A3).
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    backgroundColor: theme.colorEventSymptomLight,
    borderWidth: 1,
    borderColor: theme.colorEventSymptomBorder,
    borderRadius: theme.radiusMedium,
    paddingVertical: theme.space1,
    paddingHorizontal: theme.space2,
    // The whole row is the switch tap-target. minHeight clears the 44pt floor
    // (3am-stumbling rule) on its own, so no hitSlop is needed (it would only
    // overshoot into the surrounding padding).
    minHeight: 44,
  },
  text: {
    flex: 1,
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
    lineHeight: theme.lineHeightSM,
  },
  petName: {
    fontWeight: theme.weightSemibold,
  },
});
