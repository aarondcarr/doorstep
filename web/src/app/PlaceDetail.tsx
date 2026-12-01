/** What is known about the tapped place, shown under its row of the table. */
import type { ErrandKey } from '../core/errandKeys';
import { ERRAND_LABELS, minutesText } from './format';
import { Icon } from './icons';
import { letter, type Cell } from './table';
import type { PlaceOption } from './types';

interface Props {
  id: string;
  errand: ErrandKey;
  column: number;
  option: PlaceOption;
  countWithin10: Cell['countWithin10'];
  onClose(byKeyboard: boolean): void;
}

export function PlaceDetail({ id, errand, column, option, countWithin10, onClose }: Props) {
  return (
    <section id={id} className="detail" aria-label="Selected place">
      <button
        type="button"
        className="close"
        aria-label="Close selected place"
        // detail is 0 when Enter or Space pressed the button.
        onClick={(event) => onClose(event.detail === 0)}
      >
        <Icon name="close" />
      </button>
      {/* Focused on opening, so the next thing read is the place. */}
      <h3 tabIndex={-1}>{option.name}</h3>
      <p>
        {ERRAND_LABELS[errand]}, {minutesText(option.seconds)} min from {letter(column)} · {countWithin10} within
        10 min
      </p>
      <dl>
        <dt>Overture category</dt>
        <dd>{option.category.replaceAll('_', ' ')}</dd>
        {option.address && (
          <>
            <dt>Address</dt>
            <dd>{option.address}</dd>
          </>
        )}
        <dt>Source</dt>
        <dd>{option.sources.join(', ') || 'not stated'}</dd>
        {option.confidence !== null && (
          <>
            <dt>Overture confidence</dt>
            <dd>{Math.round(option.confidence * 100)}%</dd>
          </>
        )}
      </dl>
    </section>
  );
}
