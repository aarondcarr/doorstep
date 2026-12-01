/** Errands as rows, addresses as columns. */
import type { Origin } from '../core/url';
import type { ErrandKey } from '../core/errandKeys';
import { ERRAND_LABELS, minutesText } from './format';
import { Icon } from './icons';
import { letter, NO_STEP_FREE, type Cell, type Table } from './table';

export interface CellRef {
  column: number;
  errand: ErrandKey;
}

interface Props {
  table: Table;
  origins: Origin[];
  focus: number;
  selected: CellRef | null;
  onFocus(column: number): void;
  onSelect(cell: CellRef): void;
  onHover(cell: CellRef | null): void;
  onNext(cell: CellRef): void;
}

const rank = (cell: Cell) =>
  cell.index === 0 ? '' : cell.index === 1 ? '2nd nearest' : '3rd nearest';

export function CompareTable(props: Props) {
  const { table, origins, focus, selected } = props;
  const single = origins.length === 1;
  return (
    <table className={`compare columns-${origins.length}`}>
      <caption className="sr-only">Walking minutes to the nearest place for each errand</caption>
      <thead>
        <tr>
          <th scope="col">
            <span className="sr-only">Errand</span>
            <span aria-hidden="true">min walk</span>
          </th>
          {origins.map((origin, column) => (
            <th scope="col" key={column}>
              <button
                type="button"
                className={`column-head origin-${column}`}
                aria-pressed={focus === column}
                title={`Show the walkshed of ${origin.label}`}
                onClick={() => props.onFocus(column)}
              >
                <span className="badge">{letter(column)}</span>
                <span className="sr-only">{origin.label}</span>
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, rowIndex) => (
          <tr key={row.errand} data-errand={row.errand}>
            <th scope="row">{ERRAND_LABELS[row.errand]}</th>
            {row.cells.map((cell, column) => {
              const ref = { column, errand: row.errand };
              const where = `${ERRAND_LABELS[row.errand]} from ${letter(column)}`;
              if (!cell) {
                return (
                  <td key={column}>
                    <span className="skeleton" />
                    <span className="sr-only">{where}: loading</span>
                  </td>
                );
              }
              if (cell.blocked) {
                // Said once, down the whole column.
                return rowIndex === 0 ? (
                  <td key={column} className="blocked" rowSpan={table.rows.length}>
                    <span className="sr-only">{letter(column)}: </span>
                    {NO_STEP_FREE}
                    <span className="recover">Turn off Avoid stairs to see times.</span>
                  </td>
                ) : null;
              }
              const best = row.best.includes(column);
              const isSelected = selected?.column === column && selected.errand === row.errand;
              const { option } = cell;
              return (
                <td key={column} className={best ? 'best' : undefined} data-best={best || undefined}>
                  {option ? (
                    <>
                      <button
                        type="button"
                        className="cell"
                        aria-pressed={isSelected}
                        onClick={() => props.onSelect(ref)}
                        onMouseEnter={() => props.onHover(ref)}
                        onMouseLeave={() => props.onHover(null)}
                        onFocus={() => props.onHover(ref)}
                        onBlur={() => props.onHover(null)}
                      >
                        <span className="sr-only">{where}: </span>
                        <span className="minutes">{minutesText(option.seconds)}</span>
                        <span className="sr-only"> min,{best && ' closest,'} </span>
                        {best && (
                          <span className="best-mark" aria-hidden="true">
                            <Icon name="star" />
                          </span>
                        )}
                        <span className="place">{option.name}</span>
                        {rank(cell) && <span className="rank">{rank(cell)}</span>}
                        {single && (
                          <span className="count">
                            {cell.countWithin10} option{cell.countWithin10 === 1 ? '' : 's'} within 10 min
                          </span>
                        )}
                      </button>
                      {cell.total > 1 && (
                        <button
                          type="button"
                          className="next"
                          title="Wrong place? Show next nearest"
                          onClick={() => props.onNext(ref)}
                        >
                          <span className="sr-only">Wrong place? Show next nearest {where}, now </span>
                          <span className="sr-only">
                            {cell.index + 1} of {cell.total}
                          </span>
                          <Icon name="next" />
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="none">None within 20 min</span>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
