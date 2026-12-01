// @vitest-environment jsdom
/** The interface against a fake routing backend; places and times are invented. */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import type { MapProps } from '../src/app/mapProps';
import { ERRANDS_STORAGE } from '../src/app/prefs';
import { PlaceDetail } from '../src/app/PlaceDetail';
import { buildTable } from '../src/app/table';
import type { Backend, ErrandNearest, OriginRoute, PlaceOption } from '../src/app/types';
import type { ErrandKey } from '../src/core/errandKeys';
import type { SearchResult } from '../src/core/search';
import { decodeState } from '../src/core/url';

const option = (name: string, minutes: number): PlaceOption => ({
  id: name, name, lon: -122.4, lat: 37.76, seconds: minutes * 60, ascentMeters: 0, descentMeters: 0, path: [],
  category: 'grocery_store', address: null, sources: ['synthetic'], confidence: 0.9,
});

const nearest = (errand: ErrandKey, ...options: PlaceOption[]): ErrandNearest => ({
  errand, options, countWithin10: options.filter((o) => o.seconds <= 600).length,
});

describe('table model', () => {
  const columns = [
    [nearest('grocery', option('g0', 5)), nearest('gym', option('y0', 4)), nearest('park')],
    [nearest('grocery', option('g1', 5.3)), nearest('gym', option('y1', 9)), nearest('park')],
    [nearest('grocery', option('g2', 12)), nearest('gym', option('y2', 2)), nearest('park')],
  ];

  it('highlights every column tied on shown minutes, and none where nothing is near', () => {
    const table = buildTable(['grocery', 'gym', 'park'], columns);
    expect(table.rows.map((row) => row.best)).toEqual([[0, 1], [2], []]);
  });

  it('names the leaders in the summary', () => {
    expect(buildTable(['grocery', 'gym', 'park'], columns).summary).toBe(
      'A, B and C are each closest for 1 of 3 errands (ties count for each)',
    );
    expect(buildTable(['gym'], columns).summary).toBe('C is closest for 1 of 1 errands');
    expect(buildTable(['park'], columns).summary).toContain('None of your errands');
  });

  it('has no winner with one address, and counts what is within 10 minutes', () => {
    const table = buildTable(['grocery', 'gym', 'park'], [columns[2]]);
    expect(table.rows.map((row) => row.best)).toEqual([[], [], []]);
    expect(table.summary).toBe('1 of 3 errands within 10 minutes');
  });

  it('says nothing until every column has arrived', () => {
    const table = buildTable(['gym'], [columns[0], undefined]);
    expect(table.summary).toBe('');
    expect(table.rows[0].best).toEqual([]);
  });

  it('moves the win when a place is rejected', () => {
    const two = [
      [nearest('gym', option('near', 2), option('far', 15))],
      [nearest('gym', option('other', 6))],
    ];
    expect(buildTable(['gym'], two).rows[0].best).toEqual([0]);
    const skipped = buildTable(['gym'], two, (column) => (column === 0 ? 1 : 0));
    expect(skipped.rows[0].cells[0]?.option?.name).toBe('far');
    expect(skipped.rows[0].best).toEqual([1]);
  });
});

// A backend where the origin's latitude decides the numbers.
const MINUTES: Record<string, number> = { '37.77': 3, '37.76': 8, '37.75': 0.5 };

function fakeBackend(overrides: Partial<Backend> = {}): Backend {
  const matches = ['402 43rd Ave', '398 43rd Ave', '410 43rd Ave'].map((label, i) => ({
    label, lon: -122.5, lat: [37.77, 37.76, 37.75][i], exact: i === 0,
  }));
  return {
    load: async () => {},
    search: async (query) =>
      query.startsWith('zz')
        ? { status: 'no_result', reason: 'not_found' }
        : { status: 'ok', kind: 'address', matches },
    locate: async () => ({ status: 'out_of_area' }),
    route: async ([, lat], { errands, avoidStairs }): Promise<OriginRoute> => ({
      status: 'ok',
      ms: 1,
      totalMs: 2,
      walkshed: [[], [], []],
      errands: errands.map((errand) => {
        if (errand === 'laundromat') return nearest(errand);
        const minutes = MINUTES[String(lat)] + (avoidStairs && errand === 'gym' ? 7 : 0);
        return nearest(errand, option(`${errand} ${lat}`, minutes), option(`spare ${errand}`, 19));
      }),
    }),
    dispose: () => {},
    ...overrides,
  };
}

/** The last props the stand-in map was given. */
let map: MapProps;
function FakeMap(props: MapProps) {
  map = props;
  return null;
}

function open(url = '/', backend = fakeBackend()) {
  window.history.replaceState(null, '', url);
  const createBackend = () => backend;
  render(<App createBackend={createBackend} MapView={FakeMap} />);
  return userEvent.setup();
}

const TWO = '/?o=37.77,-122.5,First&o=37.76,-122.5,Second&e=grocery,gym,laundromat';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const row = (errand: ErrandKey) => document.querySelector(`tr[data-errand="${errand}"]`) as HTMLElement;
const minutes = (errand: ErrandKey) => [...row(errand).querySelectorAll('.minutes')].map((m) => m.textContent);
const query = () => decodeState(window.location.search);

describe('comparison view', () => {
  it('shows minutes, the place name, the winner, none-within and a summary', async () => {
    open(TWO);
    expect(await screen.findByText('A is closest for 2 of 3 errands')).toBeTruthy();
    expect(minutes('grocery')).toEqual(['3', '8']);
    const [a, b] = within(row('grocery')).getAllByRole('cell');
    expect(a.dataset.best).toBe('true');
    expect(b.dataset.best).toBeUndefined();
    expect(within(a).getByText('grocery 37.77')).toBeTruthy();
    expect(within(row('laundromat')).getAllByText('None within 20 min')).toHaveLength(2);
  });

  it('prints <1 under a minute and options within 10 minutes for a single address', async () => {
    open('/?o=37.75,-122.5,Only&e=grocery');
    expect(await screen.findByText('1 of 1 errands within 10 minutes')).toBeTruthy();
    expect(minutes('grocery')).toEqual(['<1']);
    expect(screen.getByText('1 option within 10 min')).toBeTruthy();
  });

  it('cycles to the next nearest place and back', async () => {
    const user = open(TWO);
    await screen.findByText(/closest for/);
    const button = screen.getByRole('button', { name: /^Wrong place\? Show next nearest Grocery from A/ });
    await user.click(button);
    expect(minutes('grocery')).toEqual(['19', '8']);
    expect(within(row('grocery')).getByText('2nd nearest')).toBeTruthy();
    expect(within(row('grocery')).getAllByRole('cell')[1].dataset.best).toBe('true');
    await user.click(button);
    expect(minutes('grocery')).toEqual(['3', '8']);
  });

  it('keeps a rejected place through unrelated changes and moves focus on removal', async () => {
    const user = open(TWO);
    await screen.findByText(/closest for/);
    await user.click(screen.getByRole('button', { name: /^Wrong place\? Show next nearest Grocery from B/ }));
    await user.click(screen.getByRole('button', { name: 'Remove A, First' }));
    await waitFor(() => expect(minutes('grocery')).toEqual(['19']));
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Second'));
  });

  it('keeps settings in the URL and recomputes', async () => {
    const user = open(TWO);
    await screen.findByText(/closest for/);
    expect(minutes('gym')).toEqual(['3', '8']);
    await user.click(screen.getByRole('switch', { name: 'Avoid stairs' }));
    await waitFor(() => expect(minutes('gym')).toEqual(['10', '15']));
    expect(query()).toMatchObject({ avoidStairs: true, pace: 'typical' });
    await user.click(screen.getByRole('radio', { name: 'Brisk' }));
    expect(query()).toMatchObject({
      pace: 'brisk',
      errands: ['grocery', 'gym', 'laundromat'],
      origins: [
        { lat: 37.77, lon: -122.5, label: 'First' },
        { lat: 37.76, lon: -122.5, label: 'Second' },
      ],
    });
  });

  it('restores a shared link', async () => {
    open(`${TWO}&stairs=avoid&pace=relaxed`);
    await screen.findByText(/closest for/);
    expect(screen.getByRole<HTMLInputElement>('switch').checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Relaxed' }).checked).toBe(true);
    expect(minutes('gym')).toEqual(['10', '15']);
  });

  it('adds and removes errands and addresses', async () => {
    const user = open(TWO);
    await screen.findByText(/closest for/);
    await user.click(screen.getByText(/Choose errands/));
    await user.click(screen.getByRole('button', { name: 'Library' }));
    await waitFor(() => expect(minutes('library')).toEqual(['3', '8']));
    // The catalogue's order, whatever order the link had.
    expect(query().errands).toEqual(['grocery', 'laundromat', 'gym', 'library']);
    await user.click(screen.getByRole('button', { name: 'Remove A, First' }));
    expect(query().origins.map((o) => o.label)).toEqual(['Second']);
  });
});

describe('search combobox', () => {
  it('picks a suggestion with the arrow keys and Enter', async () => {
    const user = open();
    const input = screen.getByRole('combobox');
    await user.type(input, '402 43rd');
    await screen.findByRole('listbox');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const second = screen.getByRole('option', { name: '398 43rd Ave' });
    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(second.id);
    await user.keyboard('{ArrowUp}{Enter}');
    expect(query().origins.map((o) => o.label)).toEqual(['402 43rd Ave']);
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect((input as HTMLInputElement).value).toBe('');
  });

  it('closes on Escape and takes the first match on an early Enter', async () => {
    const user = open();
    const input = screen.getByRole('combobox');
    await user.type(input, '402');
    await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.clear(input);
    await user.type(input, '402 43rd{Enter}');
    await waitFor(() => expect(query().origins).toHaveLength(1));
  });

  it('does not let Enter pick a suggestion for older text', async () => {
    const search = vi.fn(fakeBackend().search);
    const user = open('/', fakeBackend({ search }));
    const input = screen.getByRole('combobox');
    await user.type(input, '402 43rd');
    await screen.findByRole('listbox');
    search.mockImplementation(async () => ({
      status: 'ok',
      kind: 'place',
      matches: [{ label: 'Ferry Building', lon: -122.39, lat: 37.79, exact: true }],
    }));
    await user.clear(input);
    await user.type(input, 'Ferry{Enter}');
    await waitFor(() => expect(query().origins.map((o) => o.label)).toEqual(['Ferry Building']));
  });

  it('says when nothing matches', async () => {
    const user = open();
    await user.type(screen.getByRole('combobox'), 'zzzz');
    expect(await screen.findByText(/No match in San Francisco/)).toBeTruthy();
  });
});

describe('states', () => {
  it('shows loading with megabytes and skeleton rows', () => {
    const load: Backend['load'] = (report) => {
      queueMicrotask(() => report(2_400_000));
      return new Promise(() => {});
    };
    open(TWO, fakeBackend({ load }));
    expect(document.querySelectorAll('.skeleton')).toHaveLength(6);
    return screen.findByText('Loading SF walking network… 2.4 MB');
  });

  it('offers a retry when the data fails to load', async () => {
    const load = vi.fn<Backend['load']>().mockRejectedValueOnce(new Error('graph.bin: HTTP 500'));
    load.mockResolvedValue();
    const user = open(TWO, fakeBackend({ load }));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/closest for/)).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('drops an out-of-area link origin with a message', async () => {
    open('/?o=38.5,-122.5,Elsewhere', fakeBackend({ route: async () => ({ status: 'out_of_area' }) }));
    expect(await screen.findByText('Doorstep covers San Francisco only.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

const found = (label: string): SearchResult => ({
  status: 'ok',
  kind: 'place',
  matches: [{ label, lon: -122.39, lat: 37.79, exact: true }],
});
const labels = () => query().origins.map((o) => o.label);
const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

describe('search combobox while typing on', () => {
  it('forgets the highlighted suggestion, so a quick Enter takes the new text', async () => {
    const search = vi.fn(fakeBackend().search);
    const user = open('/', fakeBackend({ search }));
    const input = screen.getByRole('combobox');
    await user.type(input, '402 43rd');
    await screen.findByRole('listbox');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(input.getAttribute('aria-activedescendant')).toBeTruthy();
    search.mockImplementation(async () => found('Ferry Building'));
    await user.type(input, ' x');
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    // The old list may still be on screen; neither arrows nor Enter act on it.
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(labels()).toEqual(['Ferry Building']));
  });

  it('drops a pending Enter on Escape', async () => {
    const search = vi.fn(fakeBackend().search);
    const user = open('/', fakeBackend({ search }));
    const input = screen.getByRole('combobox');
    await user.type(input, '402');
    await screen.findByRole('listbox');
    search.mockImplementation(async () => found('Ferry Building'));
    await user.type(input, ' 43rd{Enter}{Escape}');
    await pause(250);
    expect(search).toHaveBeenLastCalledWith('402 43rd');
    expect(labels()).toEqual([]);
  });
});

describe('avoiding stairs where there is no step-free street', () => {
  const blockedAt = (lat: number) => {
    const route: Backend['route'] = async (point, settings) =>
      settings.avoidStairs && point[1] === lat ? { status: 'no_street' } : fakeBackend().route(point, settings);
    return fakeBackend({ route });
  };

  it('keeps the address and says so in its column', async () => {
    const user = open(TWO, blockedAt(37.76));
    await screen.findByText(/closest for/);
    await user.click(screen.getByRole('switch', { name: 'Avoid stairs' }));
    expect(await screen.findByText('No step-free street near this address')).toBeTruthy();
    expect(labels()).toEqual(['First', 'Second']);
    expect(screen.queryByText('No walkable street near that point.')).toBeNull();
    expect(minutes('gym')).toEqual(['10']);
    await user.click(screen.getByRole('switch', { name: 'Avoid stairs' }));
    await waitFor(() => expect(minutes('gym')).toEqual(['3', '8']));
    expect(screen.queryByText('No step-free street near this address')).toBeNull();
  });

  it('keeps a lone address from a shared link too', async () => {
    open('/?o=37.76,-122.5,Only&stairs=avoid', blockedAt(37.76));
    expect(await screen.findByRole('heading', { name: 'No step-free street near this address' })).toBeTruthy();
    expect(labels()).toEqual(['Only']);
  });
});

describe('selected place and map', () => {
  it('closes the selected place panel', async () => {
    const user = open(TWO);
    await screen.findByText(/closest for/);
    await user.click(screen.getByRole('button', { name: /^Grocery from A/ }));
    expect(screen.getByRole('region', { name: 'Selected place' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close selected place' }));
    expect(screen.queryByRole('region', { name: 'Selected place' })).toBeNull();
    expect(map.path).toBeUndefined();
    expect(map.framed).toBeUndefined();
    expect(screen.getByRole('button', { name: /^Grocery from A/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('opens under the tapped row, takes focus, and Escape goes back to the cell', async () => {
    const user = open(TWO);
    await screen.findByText(/closest for/);
    const cell = screen.getByRole('button', { name: /^Grocery from B/ });
    cell.focus();
    await user.keyboard('{Enter}');
    const detail = screen.getByRole('region', { name: 'Selected place' });
    expect(cell.getAttribute('aria-expanded')).toBe('true');
    expect(cell.getAttribute('aria-controls')).toBe(detail.id);
    expect(row('grocery').nextElementSibling!.contains(detail)).toBe(true);
    expect(detail.closest('td')!.colSpan).toBe(3);
    expect(document.activeElement).toBe(within(detail).getByRole('heading', { name: 'grocery 37.76' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Selected place' })).toBeNull();
    expect(document.activeElement).toBe(cell);
    // Focus keeps the walk drawn after a keyboard close.
    expect(map.path).toBeDefined();
  });

  it('toggles on a second tap, moves with another, and the cross returns focus', async () => {
    const user = open(TWO);
    await screen.findByText(/closest for/);
    const grocery = screen.getByRole('button', { name: /^Grocery from A/ });
    const gym = screen.getByRole('button', { name: /^Gym from A/ });
    await user.click(grocery);
    await user.click(grocery);
    expect(screen.queryByRole('region', { name: 'Selected place' })).toBeNull();
    await user.click(grocery);
    await user.click(gym);
    expect(screen.getAllByRole('region', { name: 'Selected place' })).toHaveLength(1);
    expect(row('gym').nextElementSibling!.classList.contains('detail-row')).toBe(true);
    expect(grocery.getAttribute('aria-expanded')).toBe('false');
    await user.click(screen.getByRole('button', { name: 'Close selected place' }));
    expect(document.activeElement).toBe(gym);
  });

  it('splits a column with no step-free street around the details', async () => {
    const route: Backend['route'] = async (point, settings) =>
      settings.avoidStairs && point[1] === 37.76 ? { status: 'no_street' } : fakeBackend().route(point, settings);
    const user = open(`${TWO}&stairs=avoid`, fakeBackend({ route }));
    await screen.findByText('No step-free street near this address');
    await user.click(screen.getByRole('button', { name: /^Grocery from A/ }));
    const spans = [...document.querySelectorAll<HTMLTableCellElement>('td.blocked')].map((td) => td.rowSpan);
    expect(spans).toEqual([1, 2]);
    expect(screen.getAllByText('No step-free street near this address')).toHaveLength(1);
  });

  it('does not move the camera when another cell is hovered and left', async () => {
    const user = open(TWO);
    await screen.findByText(/closest for/);
    await user.click(screen.getByRole('button', { name: /^Grocery from A/ }));
    const framed = map.framed;
    expect(framed).toBeDefined();
    const other = screen.getByRole('button', { name: /^Gym from B/ });
    await user.hover(other);
    expect(map.framed).toBe(framed);
    await user.unhover(other);
    expect(map.framed).toBe(framed);
  });

  it('asks before turning a map tap into an address', async () => {
    const locate = vi.fn<Backend['locate']>().mockResolvedValue({ status: 'ok', label: 'Pin on Test St' });
    const user = open('/', fakeBackend({ locate }));
    act(() => map.onPick([-122.41, 37.77]));
    const dialog = screen.getByRole('dialog', { name: 'Add this spot' });
    expect(dialog.textContent).toContain('Add this spot as an address?');
    expect(map.pending).toEqual([-122.41, 37.77]);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(locate).not.toHaveBeenCalled();
    expect(labels()).toEqual([]);

    act(() => map.onPick([-122.42, 37.76]));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(labels()).toEqual(['Pin on Test St']));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('focuses the walkshed of a tapped marker', async () => {
    open(TWO);
    await screen.findByText(/closest for/);
    expect(map.focus).toBe(0);
    act(() => map.onFocus(1));
    expect(map.focus).toBe(1);
    expect(map.recenter).toBe(1);
  });
});

describe('remembered errands and the address bar', () => {
  it('remembers the reader’s picks, and lets a link override them', async () => {
    const user = open();
    await user.click(screen.getByText(/Choose errands/));
    await user.click(screen.getByRole('button', { name: 'Library' }));
    const picked = ['grocery', 'pharmacy', 'coffee', 'park', 'laundromat', 'gym', 'library'];
    expect(JSON.parse(window.localStorage.getItem(ERRANDS_STORAGE)!)).toEqual(picked);
    cleanup();

    open('/');
    expect(screen.getByText('Choose errands (7)')).toBeTruthy();
    expect(query().errands).toEqual(picked);
    cleanup();

    open('/?e=grocery');
    expect(screen.getByText('Choose errands (1)')).toBeTruthy();
    // Opening someone's link does not overwrite the reader's own picks.
    expect(JSON.parse(window.localStorage.getItem(ERRANDS_STORAGE)!)).toEqual(picked);
  });

  it('ignores a damaged stored value', () => {
    window.localStorage.setItem(ERRANDS_STORAGE, '{oops');
    open('/');
    expect(screen.getByText('Choose errands (6)')).toBeTruthy();
  });

  it('keeps the sub-path and the #fragment when it writes state', async () => {
    const user = open('/doorstep/#about');
    await user.click(screen.getByRole('switch', { name: 'Avoid stairs' }));
    expect(window.location.pathname).toBe('/doorstep/');
    expect(window.location.search).toContain('stairs=avoid');
    expect(window.location.hash).toBe('#about');
  });
});

describe('climb in the place details', () => {
  const show = (ascentMeters: number, descentMeters: number) => {
    render(
      <PlaceDetail
        id="d" errand="grocery" column={0} countWithin10={1} onClose={() => {}}
        option={{ ...option('g', 5), ascentMeters, descentMeters }}
      />,
    );
    return screen.getByRole('region', { name: 'Selected place' }).querySelector('.hills')!;
  };

  it('writes the climb and descent in words, with the arrows hidden from screen readers', () => {
    const hills = show(44.6, 30.2);
    expect(hills.textContent).toBe('↑ 45 m climb, ↓ 30 m descent');
    const arrows = [...hills.querySelectorAll('[aria-hidden="true"]')].map((el) => el.textContent?.trim());
    expect(arrows).toEqual(['↑', '↓']);
  });

  it('shows only the side that is there, and says flat when both are under 2 m', () => {
    expect(show(12, 1).textContent).toBe('↑ 12 m climb');
    cleanup();
    expect(show(0, 8).textContent).toBe('↓ 8 m descent');
    cleanup();
    expect(show(1.9, 0.4).textContent).toBe('Flat walk: under 2 m of climb or descent');
  });
});
