import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { router } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { PRIVACY_POLICY_URL, TERMS_URL } from '../../constants/links';
import { readTypedName } from '../../lib/typedName';
import SignupScreen from './signup';

// Covers the load-bearing auth path (B-251 PR 6 AC): validation gate, the
// session-present name write + onboarding route, the soft-verify branch, and the
// already-registered redirect. Pure validation copy lives in lib/authValidation
// (unit-tested there); the name's move to the profile lives in lib/profile (tested there) —
// here we lock the SCREEN's wiring of those pieces.

jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), push: jest.fn() },
}));
jest.mock('../../lib/supabase', () => ({
  supabase: { auth: { signUp: jest.fn(), resend: jest.fn() } },
}));
// SafeAreaView needs a provider in a real tree; pass it through headless.
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View };
});

const mockSignUp = supabase.auth.signUp as jest.Mock;
const mockReplace = router.replace as jest.Mock;

function fillValidForm(utils: ReturnType<typeof render>, emailValue = 'jordan@email.com') {
  fireEvent.changeText(utils.getByTestId('signup-first-name'), 'Jordan');
  fireEvent.changeText(utils.getByTestId('signup-last-name'), 'Rivera');
  fireEvent.changeText(utils.getByTestId('signup-email'), emailValue);
  fireEvent.changeText(utils.getByTestId('signup-password'), 'password123');
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('SignupScreen — brand mark', () => {
  it('carries the Culprit brand mark so the account form matches the branded flow', () => {
    const utils = render(<SignupScreen />);
    // The shared AuthBrandMark exposes one grouped "Culprit" label.
    expect(utils.getByLabelText('Culprit')).toBeTruthy();
  });
});

describe('SignupScreen — what the vet report prints (CUL-3435)', () => {
  it('says the account email is shown when the optional name is left blank', () => {
    const utils = render(<SignupScreen />);
    expect(
      utils.getByText(
        'This is you, then your pet. Your name is optional; it goes on the vet report. ' +
          'Without one, the report shows your account email.',
      ),
    ).toBeTruthy();
  });
});

describe('SignupScreen — legal links (B-229/B-230)', () => {
  it('opens the hosted Terms and Privacy Policy from the acceptance line — no more stubs', async () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const utils = render(<SignupScreen />);

    fireEvent.press(utils.getByText('Terms'));
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(TERMS_URL));

    fireEvent.press(utils.getByText('Privacy Policy'));
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(PRIVACY_POLICY_URL));
    openSpy.mockRestore();
  });

  it('a failed link open falls back to naming the URL — never silent', async () => {
    const { Alert } = require('react-native');
    const openSpy = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no handler'));
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const utils = render(<SignupScreen />);
    fireEvent.press(utils.getByText('Terms'));
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        "Couldn't open link",
        `You can find our terms of service at ${TERMS_URL}.`,
      ),
    );
    openSpy.mockRestore();
    alertSpy.mockRestore();
    warn.mockRestore();
  });
});

describe('SignupScreen — validation gate', () => {
  it('blocks the network call and shows calm inline errors on an empty submit', () => {
    const utils = render(<SignupScreen />);
    fireEvent.press(utils.getByTestId('signup-submit'));

    expect(mockSignUp).not.toHaveBeenCalled();
    // The name is asked, never required (CUL-1840): no name error, ever.
    expect(utils.queryByText('Add your first name')).toBeNull();
    expect(utils.queryByText('Add your last name')).toBeNull();
    expect(utils.getByText('Enter your email address')).toBeTruthy();
    expect(utils.getByText('Choose a password')).toBeTruthy();
  });

  it('blocks a malformed email / too-short password', () => {
    const utils = render(<SignupScreen />);
    fireEvent.changeText(utils.getByTestId('signup-first-name'), 'Jordan');
    fireEvent.changeText(utils.getByTestId('signup-last-name'), 'Rivera');
    fireEvent.changeText(utils.getByTestId('signup-email'), 'nope');
    fireEvent.changeText(utils.getByTestId('signup-password'), 'short');
    fireEvent.press(utils.getByTestId('signup-submit'));

    expect(mockSignUp).not.toHaveBeenCalled();
    expect(utils.getByText("That doesn't look like an email address")).toBeTruthy();
    expect(utils.getByText('Use at least 8 characters')).toBeTruthy();
  });
});

describe('SignupScreen — session present (email confirmation off)', () => {
  it('signs up with no name at all — App Review 5.1.1, D10 on CUL-1825', async () => {
    // The defect this pins: a required name blocked an account on data nothing
    // runs on. A blank name must reach signUp and onboarding.
    mockSignUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: { access_token: 't' } }, error: null });
    const utils = render(<SignupScreen />);
    fireEvent.changeText(utils.getByTestId('signup-email'), 'jordan@email.com');
    fireEvent.changeText(utils.getByTestId('signup-password'), 'password123');
    fireEvent.press(utils.getByTestId('signup-submit'));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/onboarding/disclaimer'));
    expect(mockSignUp).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'jordan@email.com', password: 'password123' }),
    );
  });

  it('parks a first name alone when that is all the owner gave', async () => {
    mockSignUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: { access_token: 't' } }, error: null });
    const utils = render(<SignupScreen />);
    fireEvent.changeText(utils.getByTestId('signup-first-name'), 'Sam');
    fireEvent.changeText(utils.getByTestId('signup-email'), 'sam@email.com');
    fireEvent.changeText(utils.getByTestId('signup-password'), 'password123');
    fireEvent.press(utils.getByTestId('signup-submit'));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/onboarding/disclaimer'));
    expect(mockSignUp.mock.calls[0][0].options.data).toEqual({ first_name: 'Sam', last_name: '' });
  });

  it('signs up with the trimmed email, parks the owner name, and routes to onboarding', async () => {
    mockSignUp.mockResolvedValue({
      data: { session: { access_token: 't' }, user: { id: 'u1', identities: [{}] } },
      error: null,
    });
    const utils = render(<SignupScreen />);
    fillValidForm(utils, '  jordan@email.com  ');
    fireEvent.press(utils.getByTestId('signup-submit'));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/onboarding/disclaimer'));
    expect(mockSignUp).toHaveBeenCalledWith({
      email: 'jordan@email.com',
      password: 'password123',
      options: {
        // B-432: without this Supabase falls back to the project Site URL and the
        // confirmation link drops the owner on a web page.
        emailRedirectTo: 'nyx:///confirm',
        // Parked on the auth user because with confirmation ON there is no session
        // to write user_profiles with — claimSignUpName (lib/profile) moves it once there is.
        data: { first_name: 'Jordan', last_name: 'Rivera' },
      },
    });
  });
});

describe('SignupScreen — no session (email confirmation on)', () => {
  it('shows the soft verify state for a genuine new account (never routes away)', async () => {
    mockSignUp.mockResolvedValue({
      data: { session: null, user: { id: 'u1', identities: [{}] } },
      error: null,
    });
    const utils = render(<SignupScreen />);
    fillValidForm(utils);
    fireEvent.press(utils.getByTestId('signup-submit'));

    await waitFor(() => expect(utils.getByText('Check your inbox')).toBeTruthy());
    // Soft, not enforced: we do not route into the app.
    expect(mockReplace).not.toHaveBeenCalled();
    expect(utils.getByTestId('verify-resend')).toBeTruthy();
    expect(utils.getByTestId('verify-continue')).toBeTruthy();
  });

  it('a name corrected on a second try is held, even when the server only answers with an error', async () => {
    mockSignUp.mockResolvedValueOnce({ data: { session: null, user: { id: 'u1', identities: [{}] } }, error: null });
    const utils = render(<SignupScreen />);
    fillValidForm(utils);
    fireEvent.press(utils.getByTestId('signup-submit'));
    await waitFor(() => expect(utils.getByTestId('verify-back')).toBeTruthy());
    fireEvent.press(utils.getByTestId('verify-back'));
    fireEvent.changeText(utils.getByTestId('signup-last-name'), 'Riviera ');
    // Inside the resend limit GoTrue refuses the second try, and the first email still works.
    mockSignUp.mockResolvedValueOnce({ data: { session: null, user: null }, error: { code: 'over_email_send_rate_limit', message: 'wait' } });
    fireEvent.press(utils.getByTestId('signup-submit'));
    await waitFor(() => expect(mockSignUp).toHaveBeenCalledTimes(2));
    expect(await readTypedName('Jordan@Email.com')).toEqual({ firstName: 'Jordan', lastName: 'Riviera' });
    expect(await readTypedName('someone.else@email.com')).toBeNull();
    // She confirms from the first email elsewhere, then presses sign up again as the alert said.
    mockSignUp.mockResolvedValueOnce({ data: { session: null, user: { id: 'u1', identities: [] } }, error: null });
    fireEvent.press(utils.getByTestId('signup-submit'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(auth)/login'));
    expect(await readTypedName('jordan@email.com')).toEqual({ firstName: 'Jordan', lastName: 'Riviera' });
  });

  // B-401: the tertiary action used to read "Verify later · continue for now"
  // and route to /login — promising entry the app cannot grant, since an
  // unconfirmed account cannot pass the login wall. Harmless while confirmation
  // was OFF; a stranding dead-end the day it flipped ON.
  it('offers an honest exit that promises only what it delivers', async () => {
    mockSignUp.mockResolvedValue({
      data: { session: null, user: { id: 'u1', identities: [{}] } },
      error: null,
    });
    const utils = render(<SignupScreen />);
    fillValidForm(utils);
    fireEvent.press(utils.getByTestId('signup-submit'));
    await waitFor(() => expect(utils.getByText('Check your inbox')).toBeTruthy());

    // The label no longer claims the owner can carry on into the app.
    expect(utils.queryByText('Verify later · continue for now')).toBeNull();
    expect(utils.getByText("I'll do this later")).toBeTruthy();

    fireEvent.press(utils.getByTestId('verify-continue'));
    // Lands on the Landing, NOT the sign-in form they would immediately fail.
    expect(mockReplace).toHaveBeenCalledWith('/(auth)');
    expect(mockReplace).not.toHaveBeenCalledWith('/(auth)/login');
  });

  it('does not frame confirmation as optional (it is now the only way in)', async () => {
    mockSignUp.mockResolvedValue({
      data: { session: null, user: { id: 'u1', identities: [{}] } },
      error: null,
    });
    const utils = render(<SignupScreen />);
    fillValidForm(utils, 'jordan@email.com');
    fireEvent.press(utils.getByTestId('signup-submit'));
    await waitFor(() => expect(utils.getByText('Check your inbox')).toBeTruthy());

    // "you can do this anytime" read as optional. B-401's replacement promised only
    // the manual return trip the app could then deliver; B-432 built the deep link,
    // so the copy now promises the better thing — and keeps the PKCE caveat, since
    // the verifier only exists on the phone that signed up.
    expect(utils.queryByText(/you can do this anytime/)).toBeNull();
    expect(utils.queryByText(/come back here and\s+sign in/)).toBeNull();
    expect(utils.getByText(/Open it on this phone/)).toBeTruthy();
  });

  it('resends with the same deep link as the original send (B-432)', async () => {
    // The resend is the control a stuck owner is most likely to press, so a link
    // that skipped emailRedirectTo would reintroduce the exact bug this fixes, on
    // the exact path where it hurts most.
    mockSignUp.mockResolvedValue({
      data: { session: null, user: { id: 'u1', identities: [{}] } },
      error: null,
    });
    (supabase.auth.resend as jest.Mock).mockResolvedValue({ error: null });
    const utils = render(<SignupScreen />);
    fillValidForm(utils, 'jordan@email.com');
    fireEvent.press(utils.getByTestId('signup-submit'));
    await waitFor(() => expect(utils.getByText('Check your inbox')).toBeTruthy());

    fireEvent.press(utils.getByTestId('verify-resend'));

    await waitFor(() =>
      expect(supabase.auth.resend).toHaveBeenCalledWith({
        type: 'signup',
        email: 'jordan@email.com',
        options: { emailRedirectTo: 'nyx:///confirm' },
      }),
    );
  });

  it('maps a rate-limited resend to a wait, not a security lecture', async () => {
    const { Alert } = require('react-native');
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockSignUp.mockResolvedValue({
      data: { session: null, user: { id: 'u1', identities: [{}] } },
      error: null,
    });
    (supabase.auth.resend as jest.Mock).mockResolvedValue({
      error: { message: 'For security purposes, you can only request this after 47 seconds.' },
    });
    const utils = render(<SignupScreen />);
    fillValidForm(utils);
    fireEvent.press(utils.getByTestId('signup-submit'));
    await waitFor(() => expect(utils.getByText('Check your inbox')).toBeTruthy());

    fireEvent.press(utils.getByTestId('verify-resend'));

    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    const [title, message] = alertSpy.mock.calls[0];
    expect(title).toBe('Give it a moment');
    expect(message).toContain('47 seconds');
    expect(message).not.toContain('For security purposes');
    alertSpy.mockRestore();
  });

  it('lets a stranded user go back from verify to fix a mistyped email (no dead end)', async () => {
    mockSignUp.mockResolvedValue({
      data: { session: null, user: { id: 'u1', identities: [{}] } },
      error: null,
    });
    const utils = render(<SignupScreen />);
    fillValidForm(utils);
    fireEvent.press(utils.getByTestId('signup-submit'));
    await waitFor(() => expect(utils.getByText('Check your inbox')).toBeTruthy());

    fireEvent.press(utils.getByTestId('verify-back'));
    // Back on the form (email field is present again), not stranded on verify.
    expect(utils.getByTestId('signup-email')).toBeTruthy();
    expect(utils.queryByText('Check your inbox')).toBeNull();
  });

  it('redirects an already-registered email to login instead of the verify state', async () => {
    // Empty identities array = the email is already registered (Supabase hides this
    // while confirmation is on).
    mockSignUp.mockResolvedValue({
      data: { session: null, user: { id: 'u1', identities: [] } },
      error: null,
    });
    const utils = render(<SignupScreen />);
    fillValidForm(utils);
    fireEvent.press(utils.getByTestId('signup-submit'));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(auth)/login'));
    expect(utils.queryByText('Check your inbox')).toBeNull();
  });
});

describe('SignupScreen — social auth flag', () => {
  it('hides the Apple/Google block while SOCIAL_AUTH_ENABLED is off (clean store build)', () => {
    const utils = render(<SignupScreen />);
    expect(utils.queryByTestId('signup-social')).toBeNull();
  });
});
