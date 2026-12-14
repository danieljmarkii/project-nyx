// Throwaway: a deliberately failing test for the CI triage pilot's end to end check.
// Never merged; its draft PR is closed and the branch deleted.
describe('ci triage throwaway', () => {
  it('fails on purpose', () => {
    expect(1).toBe(2);
  });
});
