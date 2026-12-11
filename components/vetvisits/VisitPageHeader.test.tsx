import { render, screen } from '@testing-library/react-native';
import { VisitPageHeader } from './VisitPageHeader';

// The one page's header, shared by its faces (Correct the visit §4.5; frame F8).

const HIDDEN = { includeHiddenElements: true } as const;

describe('VisitPageHeader', () => {
  it('is one element for VoiceOver: the face in words, whose visit, then where and why', () => {
    render(
      <VisitPageHeader face="visited" eyebrow="Visited · Wed, Sep 16" spoken="Visited, Wednesday, Sep 16" petName="Nyx" subtitle="Completely Cat Clinic · Dr Coleman · recheck" />,
    );
    const header = screen.getByTestId('visit-header');
    expect(header.props.accessible).toBe(true);
    expect(header.props.accessibilityRole).toBe('header');
    expect(header.props.accessibilityLabel).toBe(
      'Visited, Wednesday, Sep 16. Nyx’s vet visit. Completely Cat Clinic, Dr Coleman, recheck',
    );
    expect(screen.getByText('Visited · Wed, Sep 16')).toBeTruthy();
  });

  it('with no sub-line it draws none and says none', () => {
    render(<VisitPageHeader face="today" eyebrow="Today" spoken="Today" petName="Nyx" subtitle="" />);
    expect(screen.getByTestId('visit-header').props.accessibilityLabel).toBe('Today. Nyx’s vet visit');
    expect(screen.getByTestId('face-today', HIDDEN)).toBeTruthy();
  });
});
