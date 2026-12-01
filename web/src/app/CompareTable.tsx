/** Errands as rows, addresses as columns; the tapped place opens under its row. */
import { Fragment, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { Origin } from '../core/url';
import type { ErrandKey } from '../core/errandKeys';
import { ERRAND_LABELS, minutesText } from './format';
import { Icon } from './icons';
import { PlaceDetail } from './PlaceDetail';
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
  onClose(byKeyboard: boolean): void;
  onHover(cell: CellRef | null): void;
  onNext(cell: CellRef): void;
}

const rank = (cell: Cell) =>
  cell.index === 0 ? '' : cell.index === 1 ? '2nd nearest' : '3rd nearest';

const detailId = ({ column, errand }: CellRef) => `place-${errand}-${column}`;

/** What to do once the table has been redrawn around a tapped control. */
interface Tap {
  control: HTMLElement;
  top: number;
  /** Move to the details and make sure they are on screen. */
  reveal: boolean;
}

/** Scrolls the details into view without losing the row they belong to. */
function reveal(detail: HTMLElement) {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const behavior = still ? 'auto' : 'smooth';
  const row = detail.closest('tr')!.previousElementSibling as HTMLElement;
  const panel = detail.closest<HTMLElement>('.panel');
  const header = detail.closest('table')!.tHead!.offsetHeight;
  // On a very short screen both cannot fit: the tapped row wins.
  if (panel && row.offsetHeight + detail.offsetHeight > panel.clientHeight - header) {
    row.scrollIntoView?.({ block: 'start', behavior });
  } else {
    detail.scrollIntoView?.({ block: 'nearest', behavior });
  }
}

export function CompareTable(props: Props) {
  const { table, origins, focus, selected } = props;
  const single = origins.length === 1;
  const element = useRef<HTMLTableElement>(null);
  const tap = useRef<Tap | null>(null);

  const openRow = table.rows.findIndex(
    (row) => row.errand === selected?.errand && row.cells[selected.column]?.option,
  );
  const open = openRow < 0 ? null : selected;
  const openCell = open ? table.rows[openRow].cells[open.column] : undefined;

  const remember = (control: HTMLElement, show: boolean) => {
    tap.current = { control, top: control.getBoundingClientRect().top, reveal: show };
  };

  useLayoutEffect(() => {
    const last = tap.current;
    tap.current = null;
    if (!last || !element.current) return;
    // Details closing higher up would pull the tapped control away; scroll it back.
    const panel = element.current.closest<HTMLElement>('.panel');
    const moved = last.control.getBoundingClientRect().top - last.top;
    if (panel && moved) panel.scrollTop += moved;
    const detail = element.current.querySelector<HTMLElement>('.detail');
    if (!last.reveal || !detail) return;
    detail.querySelector('h3')!.focus({ preventScroll: true });
    reveal(detail);
  }, [selected]);

  const close = (byKeyboard: boolean) => {
    const cell = element.current?.querySelector<HTMLElement>('.cell[aria-expanded="true"]');
    cell?.focus({ preventScroll: true });
    cell?.closest('tr')!.scrollIntoView?.({ block: 'nearest' });
    // After the focus, so a pointer close can drop the walk that focusing draws.
    props.onClose(byKeyboard);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    close(true);
  };

  /** A column with no step-free street is one tall cell, split around the details. */
  const blocked = (column: number, rowIndex: number) => {
    const total = table.rows.length;
    const split = openRow >= 0 && openRow < total - 1 ? openRow + 1 : total;
    if (rowIndex !== 0 && rowIndex !== split) return null;
    // The first part stops short of the details row; the second starts after it.
    const span = rowIndex === 0 ? split : total - split;
    // Said once, in the longer part.
    const speaks = (rowIndex === 0) === split >= total - split;
    return (
      <td key={column} className="blocked" rowSpan={span}>
        {speaks && (
          <>
            <span className="sr-only">{letter(column)}: </span>
            {NO_STEP_FREE}
            <span className="recover">Turn off Avoid stairs to see times.</span>
          </>
        )}
      </td>
    );
  };

  return (
    <table ref={element} className={`compare columns-${origins.length}`} onKeyDown={onKeyDown}>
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
          <Fragment key={row.errand}>
            <tr data-errand={row.errand}>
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
                if (cell.blocked) return blocked(column, rowIndex);
                const best = row.best.includes(column);
                const expanded = open?.column === column && open.errand === row.errand;
                const { option } = cell;
                return (
                  <td key={column} className={best ? 'best' : undefined} data-best={best || undefined}>
                    {option ? (
                      <>
                        <button
                          type="button"
                          className="cell"
                          aria-expanded={expanded}
                          aria-controls={detailId(ref)}
                          onClick={(event) => {
                            // Tapping the open cell closes it; focus is already here.
                            if (expanded) return props.onClose(event.detail === 0);
                            remember(event.currentTarget, true);
                            props.onSelect(ref);
                          }}
                          onMouseEnter={() => props.onHover(ref)}
                          onMouseLeave={() => props.onHover(null)}
                          onFocus={() => props.onHover(ref)}
                          onBlur={() => props.onHover(null)}
                        >
                          <span className="sr-only">{where}: </span>
                          <span className="head">
                            <span className="minutes">{minutesText(option.seconds)}</span>
                            <span className="sr-only"> min,{best && ' closest,'} </span>
                            {best && (
                              <span className="best-mark" aria-hidden="true">
                                <Icon name="star" />
                              </span>
                            )}
                          </span>
                          <span className="place" title={option.name}>
                            {option.name}
                          </span>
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
                            onClick={(event) => {
                              // Stay on the button, so the next tap lands too.
                              remember(event.currentTarget, false);
                              props.onNext(ref);
                            }}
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
            {open && openCell?.option && rowIndex === openRow && (
              <tr className="detail-row">
                <td colSpan={origins.length + 1}>
                  <PlaceDetail
                    id={detailId(open)}
                    errand={open.errand}
                    column={open.column}
                    option={openCell.option}
                    countWithin10={openCell.countWithin10}
                    onClose={close}
                  />
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}
