// Home's spine (History v2, HV-10 / CUL-1167; spec §5.1 "what rides it", §5.6, H-8):
// today's day drawn with History's first paint and its open in place, wherever Design v2
// draws Home's Today card. It lays the model's nodes down the thread through the one row
// Home and History share, with two motions and nothing else:
//   • the first paint: the thread draws down and the rows land as it passes, once per mount
//     identity (the pet and the day), when today's read first answers. TodayCard holds the
//     paint ledger (it knows when the read answered); this draws what it grants.
//   • a run opens in place (`openInPlace`), the one choreography History's cards and the
//     Patterns month use.
//
// Design v2's first spine (`components/surfaces/home/Spine.tsx`) drew the same nodes with
// neither motion; it retired when History v2 went to every account (HV-14 / CUL-1175). The
// open state is per node id and per mount (the fold's rule for what a disclosure is).
//
// This file paints a photographed vomit's `worth_a_call` through the row and hosts its
// arrival on the node; no haptic here (C-16), and it is named in `guards/haptics.test.ts`'s
// ALWAYS_SCANNED.

import { useCallback, useState } from 'react';
import { StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import type { DayNode } from '../../lib/dayNodes';
import { carryOpenRuns } from '../../lib/openRunCarry';
import { DayNodeRow } from '../dayRow/DayNodeRow';
import type { RowArrival } from '../motion/dayArrivalMotion';
import { ThreadDraw, type ThreadGeometry } from '../motion/ThreadDraw';
import { SPINE_THREAD } from '../recap/DaySpine';

/** Home's thread: the frame's own, on the spine's left edge. */
const HOME_THREAD: ThreadGeometry = {
  x: SPINE_THREAD.x,
  dotCenterY: SPINE_THREAD.dotCenterY,
  lineW: SPINE_THREAD.lineW,
  color: SPINE_THREAD.dayColor,
};

export interface HomeSpineProps {
  nodes: DayNode[];
  onOpen?: (id: string) => void;
  /** TodayCard's paint ledger's token for today, or null: nothing to draw. */
  drawToken: string | null;
  claimDraw: (token: string) => boolean;
  /** Rows arriving in the day as they mount, by event id (CUL-3161; TodayCard decides
   *  which). A symptom row never carries the wash, whatever it is handed. */
  arrivals?: ReadonlyMap<string, RowArrival>;
}

export function HomeSpine({ nodes, onOpen, drawToken, claimDraw, arrivals }: HomeSpineProps) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((id: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  // A re-keyed run (an earlier meal logged, its first meal deleted) stays open: carried in
  // the render that brings the new nodes, so its row never mounts closed (CUL-1757).
  const [carriedFrom, setCarriedFrom] = useState(nodes);
  if (carriedFrom !== nodes) {
    setCarriedFrom(nodes);
    const carried = carryOpenRuns(open, carriedFrom, nodes);
    if (carried !== open) setOpen(carried);
  }
  const rows = nodes.map((node, i) => ({
    key: node.id,
    node: (
      <DayNodeRow
        node={node}
        isFirst={i === 0}
        isLast={i === nodes.length - 1}
        expanded={open.has(node.id)}
        onToggle={toggle}
        onOpen={onOpen}
        openInPlace
        arrival={arrivalFor(node, arrivals)}
      />
    ),
  }));
  return (
    <ThreadDraw
      rows={rows}
      token={drawToken}
      claim={claimDraw}
      thread={HOME_THREAD}
      style={styles.spine}
      testID="home-spine"
    />
  );
}

function arrivalFor(node: DayNode, arrivals: ReadonlyMap<string, RowArrival> | undefined): RowArrival | null {
  if (!arrivals || node.kind === 'compact') return null;
  const a = arrivals.get(node.id);
  if (!a) return null;
  return node.category === 'symptom' ? { ...a, wash: false } : a;
}

const styles = StyleSheet.create({
  // The shipped spine's own inset under the count line.
  spine: { marginTop: theme.space2 },
});
