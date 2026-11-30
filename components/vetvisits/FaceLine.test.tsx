import { render, screen } from '@testing-library/react-native';
import * as RN from 'react-native';
import { FACE_LINE_MAX_FONT_SCALE, FaceLine, VISIT_FACES, faceLineShows } from './FaceLine';
import { theme } from '../../constants/theme';

// Correct the visit row 02 (CUL-2817, CV-02.1, CV-02.10): the face line is an indicator,
// never a control.

// C-6: a press can descend from a composite, so "not touchable" is asserted by walking UP
// to the nearest responder host and finding none.
function owningTouchable(node: ReturnType<typeof screen.getByText>) {
  let cur: typeof node | null = node;
  while (cur) {
    if (cur.props && typeof cur.props.onStartShouldSetResponder === 'function') return cur;
    cur = cur.parent;
  }
  return null;
}

function mockFontScale(fontScale: number) {
  jest.spyOn(RN.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
}
const HIDDEN = { includeHiddenElements: true } as const;

afterEach(() => jest.restoreAllMocks());

describe('FaceLine', () => {
  it.each(VISIT_FACES.map((f) => f.face))('draws the three faces with %s in primary ink and the others quiet', (face) => {
    render(<FaceLine face={face} />);
    const families = new Set<unknown>();
    for (const f of VISIT_FACES) {
      const style = RN.StyleSheet.flatten(screen.getByText(f.label, HIDDEN).props.style);
      expect(style.color).toBe(f.face === face ? theme.colorTextPrimary : theme.colorTextTertiary);
      expect(style.fontSize).toBe(theme.textXS);
      families.add(style.fontFamily);
    }
    // One weight on every word (`ThemedText` resolves it to a family): the current face
    // differs by ink alone, never by a heavier cut that would read as a selected tab.
    expect(families.size).toBe(1);
  });

  it('is not touchable: no word has an owning responder (owningTouchable null)', () => {
    render(<FaceLine face="visited" />);
    for (const f of VISIT_FACES) expect(owningTouchable(screen.getByText(f.label, HIDDEN))).toBeNull();
  });

  it('is skipped by assistive tech: the header already says the face (frame F8)', () => {
    render(<FaceLine face="visited" />);
    const row = screen.getByTestId('face-line', { includeHiddenElements: true });
    expect(row.props.accessibilityElementsHidden).toBe(true);
    expect(row.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('shows up to AX3 and hides above it (frame F6: the two largest sizes)', () => {
    expect(faceLineShows(1)).toBe(true);
    expect(faceLineShows(FACE_LINE_MAX_FONT_SCALE)).toBe(true);
    expect(faceLineShows(3.143)).toBe(false);
    expect(faceLineShows(3.571)).toBe(false);

    mockFontScale(3.143);
    render(<FaceLine face="visited" />);
    expect(screen.queryByTestId('face-line', { includeHiddenElements: true })).toBeNull();
  });
});
