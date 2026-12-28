// How expo-file-system's promise calls behave on a phone, for the suites' in-memory files.
//
// `copy` and `move` (since 56.0.0) and `write` (since 58.0.0) run on a background queue and
// answer later, while `exists`, `size` and `delete()` answer at once. A stand-in that finished
// them on the spot kept every suite green while each phone clip save failed and each vet paper
// opened on a second phone lost its file (CUL-3372). So a stand-in's `copy` / `move` / `write`
// go through `late`, and its `copySync` / `moveSync` / `writeSync` do the work at once.
//
// The timer is captured here, so a suite's fake timers never hold a file call up.

const realSetTimeout = setTimeout;

/** Runs `work` a few milliseconds from now, as a phone's file queue would, never on this tick. */
export function late(work: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    realSetTimeout(() => {
      try {
        work();
        resolve();
      } catch (e) {
        reject(e);
      }
    }, 3);
  });
}
