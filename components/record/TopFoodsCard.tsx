// The foods logged most since the last visit (CUL-3330; docs/nyx-record-requirements.md §2.5).
// How often a food was logged, never how well it went down: that is the next card's.
import { colorRoles } from '../../constants/theme';
import type { TopFoodsModel } from '../../lib/recordCards';
import { CardNote, CountedLine, RecordCard } from './RecordCard';
import { topFoodsNotes, topFoodsTitle } from './cardWords';

export function TopFoodsCard({ model, today }: { model: TopFoodsModel; today: string }) {
  const notes = topFoodsNotes(model);
  return (
    <RecordCard title={topFoodsTitle(model, today)} testID="record-card-foods">
      {model.foods.map((f) => (
        <CountedLine key={f.key} label={f.name} tag={f.treat ? 'treat' : undefined} count={f.count} most={model.foods[0].count} color={colorRoles.positive.glyphOnLight} />
      ))}
      {notes !== null ? <CardNote>{notes}</CardNote> : null}
    </RecordCard>
  );
}
