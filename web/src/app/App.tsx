import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { DEFAULT_ERRANDS, ERRAND_KEYS, PACES, type ErrandKey, type PaceName } from '../core/errandKeys';
import type { LonLat } from '../core/geo';
import type { Match } from '../core/search';
import { encodeState, MAX_ORIGINS, type AppState, type Origin } from '../core/url';
import { CompareTable, type CellRef } from './CompareTable';
import { EXAMPLES } from './examples';
import { ERRAND_LABELS, minutesText, paceText, PACE_LABELS } from './format';
import { Icon } from './icons';
import type { MapProps } from './mapProps';
import { initialState, saveErrands } from './prefs';
import { SearchBox } from './SearchBox';
import { buildTable, letter } from './table';
import type { Backend, OriginRoute, RouteSettings } from './types';

interface Props {
  createBackend(): Backend;
  MapView: ComponentType<MapProps>;
}

type Network = { status: 'loading'; bytes: number } | { status: 'ready' } | { status: 'failed'; message: string };

const OUTSIDE = 'Doorstep covers San Francisco only.';
const NO_STREET = 'No walkable street near that point.';

const originId = ({ lat, lon }: Origin) => `${lat.toFixed(6)},${lon.toFixed(6)}`;

export function App({ createBackend, MapView }: Props) {
  const [state, setState] = useState<AppState>(() => initialState(window.location.search));
  const [attempt, setAttempt] = useState(0);
  const [backend, setBackend] = useState<Backend | null>(null);
  const [network, setNetwork] = useState<Network>({ status: 'loading', bytes: 0 });
  const [routes, setRoutes] = useState<Record<string, OriginRoute>>({});
  const [focus, setFocus] = useState(0);
  /** Counts taps on an address, so tapping the current one brings it back into view. */
  const [recenter, setRecenter] = useState(0);
  const [selected, setSelected] = useState<CellRef | null>(null);
  const [hovered, setHovered] = useState<CellRef | null>(null);
  const [skips, setSkips] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState('');
  const [shared, setShared] = useState('');
  /** A tapped map spot, until the reader confirms or dismisses it. */
  const [pending, setPending] = useState<LonLat | undefined>();
  const { origins, errands, pace, avoidStairs } = state;

  useEffect(() => {
    const next = createBackend();
    setBackend(next);
    setNetwork({ status: 'loading', bytes: 0 });
    let live = true;
    next
      .load((bytes) => live && setNetwork((now) => (now.status === 'loading' ? { status: 'loading', bytes } : now)))
      .then(
        () => live && setNetwork({ status: 'ready' }),
        (error: Error) => live && setNetwork({ status: 'failed', message: error.message }),
      );
    return () => {
      live = false;
      next.dispose();
    };
  }, [createBackend, attempt]);

  // The address bar always reproduces the view.
  useEffect(() => {
    const isDefault =
      !origins.length && pace === 'typical' && !avoidStairs && errands.join() === DEFAULT_ERRANDS.join();
    const query = isDefault ? '' : `?${encodeState(state)}`;
    // Keep the path the site is served under, and any #fragment.
    window.history.replaceState(null, '', window.location.pathname + query + window.location.hash);
    setShared('');
  }, [state, origins, errands, pace, avoidStairs]);

  const settings = useMemo<RouteSettings>(() => ({ errands, pace, avoidStairs }), [errands, pace, avoidStairs]);

  useEffect(() => {
    if (!backend || network.status !== 'ready') return;
    let live = true;
    Promise.all(
      origins.map(async (origin) => [originId(origin), await backend.route([origin.lon, origin.lat], settings)] as const),
    ).then(
      (entries) => {
        if (!live) return;
        setRoutes(Object.fromEntries(entries));
        for (const [id, result] of entries) {
          if (result.status !== 'ok') continue;
          const total = `${result.totalMs.toFixed(1)} ms with places and walkshed`;
          console.info(`[doorstep] dijkstra ${id}: ${result.ms.toFixed(1)} ms (${total})`);
        }
        // Avoiding stairs never deletes an address: its column says why it is empty.
        const rejected = entries.filter(
          ([, result]) => result.status !== 'ok' && !(settings.avoidStairs && result.status === 'no_street'),
        );
        if (rejected.length) {
          setNotice(rejected.some(([, r]) => r.status === 'out_of_area') ? OUTSIDE : NO_STREET);
          const ids = new Set(rejected.map(([id]) => id));
          setState((now) => ({ ...now, origins: now.origins.filter((o) => !ids.has(originId(o))) }));
        }
      },
      (error: Error) => live && setNetwork({ status: 'failed', message: error.message }),
    );
    return () => {
      live = false;
    };
  }, [backend, network.status, origins, settings]);

  const addOrigin = useCallback((origin: Origin) => {
    setNotice('');
    setState((now) => {
      if (now.origins.some((o) => originId(o) === originId(origin))) {
        setNotice('That address is already in the comparison.');
        return now;
      }
      if (now.origins.length >= MAX_ORIGINS) {
        setNotice('Remove an address to add another (maximum three).');
        return now;
      }
      setFocus(now.origins.length);
      return { ...now, origins: [...now.origins, origin] };
    });
  }, []);

  const search = useCallback(
    (query: string) => (backend ? backend.search(query) : Promise.reject(new Error('not ready'))),
    [backend],
  );

  const pickMatch = (match: Match) => addOrigin({ lat: match.lat, lon: match.lon, label: match.label });

  const dropPin = useCallback(
    ([lon, lat]: LonLat) => {
      backend?.locate([lon, lat]).then(
        (found) => {
          if (found.status === 'ok') addOrigin({ lat, lon, label: found.label });
          else setNotice(found.status === 'out_of_area' ? OUTSIDE : NO_STREET);
        },
        () => setNotice('The pin could not be placed. Try again.'),
      );
    },
    [backend, addOrigin],
  );

  const tryExample = async () => {
    if (!backend) return;
    try {
      const found = await Promise.all(
        EXAMPLES.map(async (query) => {
          const result = await backend.search(query);
          if (result.status !== 'ok') throw new Error(query);
          const { lat, lon, label } = result.matches[0];
          return { lat, lon, label };
        }),
      );
      setFocus(0);
      setSelected(null);
      setSkips({});
      setRecenter(0);
      setNotice('');
      setState((now) => ({ ...now, origins: found }));
    } catch {
      setNotice('The example could not be loaded. Check your connection and try again.');
    }
  };

  const show = useCallback((column: number) => {
    setFocus(column);
    setRecenter((n) => n + 1);
  }, []);

  const tapMap = useCallback(
    (point: LonLat) => {
      if (origins.length >= MAX_ORIGINS) setNotice('Remove an address to add another (maximum three).');
      else setPending(point);
    },
    [origins.length],
  );

  const confirmPin = () => {
    if (pending) dropPin(pending);
    setPending(undefined);
  };

  // An address added or removed another way makes an unanswered tap stale.
  useEffect(() => setPending(undefined), [origins]);

  const change = (patch: Partial<AppState>) => {
    // Stairs and pace can reorder the places, so "2nd nearest" would change meaning.
    if (patch.pace !== undefined || patch.avoidStairs !== undefined) setSkips({});
    setState((now) => ({ ...now, ...patch }));
  };

  const remove = (column: number) => {
    setSelected(null);
    setHovered(null);
    setFocus(0);
    change({ origins: origins.filter((_, i) => i !== column) });
    // The pressed button is gone; keep keyboard users where they were.
    requestAnimationFrame(() => {
      const next = document.querySelector<HTMLElement>('.origin-name') ?? document.querySelector('[role="combobox"]');
      next?.focus();
    });
  };

  const toggleErrand = (key: ErrandKey) => {
    setSelected(null);
    // Keep the catalogue's order, so links and tables are stable.
    const picked = ERRAND_KEYS.filter((k) => (k === key ? !errands.includes(k) : errands.includes(k)));
    // Only the reader's own taps are remembered, not the picks in a shared link.
    saveErrands(picked);
    change({ errands: picked });
  };

  const results = origins.map((origin) => routes[originId(origin)]);
  const columns = results.map((result) => {
    if (result?.status === 'ok') return result.errands;
    return avoidStairs && result?.status === 'no_street' ? ('no_step_free' as const) : undefined;
  });
  const skipKey = (column: number, errand: ErrandKey) =>
    `${origins[column] ? originId(origins[column]) : ''}|${errand}`;
  const table = buildTable(errands, columns, (column, errand) => skips[skipKey(column, errand)] ?? 0);

  const shown = Math.min(focus, Math.max(0, origins.length - 1));
  const cellAt = (ref: CellRef | null) =>
    ref ? table.rows.find((row) => row.errand === ref.errand)?.cells[ref.column] : undefined;
  const active = cellAt(hovered) ? hovered : selected;
  const activeOption = cellAt(active)?.option;
  const detail = cellAt(selected);
  const focused = results[shown];

  const select = (ref: CellRef) => {
    setSelected(ref);
    setFocus(ref.column);
  };

  const next = (ref: CellRef) => {
    const key = skipKey(ref.column, ref.errand);
    setSkips((now) => ({ ...now, [key]: ((now[key] ?? 0) + 1) % (cellAt(ref)?.total || 1) }));
    select(ref);
  };

  const closeDetail = (byKeyboard: boolean) => {
    // Keyboard users go back to the cell the panel came from; focusing it keeps
    // its walk drawn, as focus does anywhere in the table.
    if (byKeyboard) document.querySelector<HTMLElement>('.cell[aria-pressed="true"]')?.focus();
    else setHovered(null);
    setSelected(null);
  };

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShared('Link copied.');
    } catch {
      setShared('Copy the address from your browser bar.');
    }
  };

  const loadingText =
    network.status === 'loading' ? `Loading SF walking network… ${(network.bytes / 1e6).toFixed(1)} MB` : '';

  return (
    <div className="app">
      <main className={origins.length ? 'panel comparing' : 'panel'}>
        <header>
          <h1>Doorstep</h1>
          <p className="tagline">Compare apartments by what you can actually walk to.</p>
        </header>

        <SearchBox search={search} onPick={pickMatch} full={origins.length >= MAX_ORIGINS} count={origins.length} />

        <p className="notice" role="alert">
          {notice}
        </p>

        {origins.length === 0 && (
          <section className="empty">
            <button type="button" className="primary" onClick={tryExample} disabled={!backend || network.status === 'failed'}>
              Try an example
            </button>
            <p>
              Enter up to three San Francisco addresses, or tap the map. You get the walking minutes from each to
              your errands, side by side.
            </p>
          </section>
        )}

        {network.status === 'failed' ? (
          <div className="failure" role="alert">
            <p>
              <strong>The walking network did not load.</strong> Check your connection, then retry.
            </p>
            <p className="hint">Details: {network.message}</p>
            <button type="button" className="primary" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
          </div>
        ) : (
          <p className="loading" role="status">
            {loadingText}
          </p>
        )}

        {origins.length > 0 && (
            <ul className="origins" aria-label="Addresses" data-count={origins.length}>
              {origins.map((origin, column) => (
                <li key={originId(origin)} className={`origin-${column}`}>
                  <button
                    type="button"
                    className="origin-name"
                    aria-pressed={shown === column}
                    title={origin.label}
                    onClick={() => show(column)}
                  >
                    <span className="badge">{letter(column)}</span>
                    <span>{origin.label || 'Shared point'}</span>
                  </button>
                  <button
                    type="button"
                    className="remove"
                    aria-label={`Remove ${letter(column)}, ${origin.label}`}
                    onClick={() => remove(column)}
                  >
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ul>
        )}

        <fieldset className="settings">
          <legend className="sr-only">Walking settings</legend>
          <label className="switch">
            <input
              type="checkbox"
              role="switch"
              checked={avoidStairs}
              aria-describedby="stairs-hint"
              onChange={(event) => change({ avoidStairs: event.target.checked })}
            />
            <span>Avoid stairs</span>
          </label>
          <span id="stairs-hint" className="hint">
            for strollers, wheelchairs, heavy bags
          </span>
          <div className="pace" role="radiogroup" aria-label="Walking pace">
            {(Object.keys(PACES) as PaceName[]).map((name) => (
              <label key={name}>
                <input type="radio" name="pace" checked={pace === name} onChange={() => change({ pace: name })} />
                <span>{PACE_LABELS[name]}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {origins.length > 0 && network.status !== 'failed' && (
          <section aria-label="Comparison" aria-busy={!table.summary}>
            <h2 className="summary" aria-live="polite">
              {table.summary || 'Working out the walks…'}
            </h2>
            {errands.length > 0 && (
              <CompareTable
                table={table}
                origins={origins}
                focus={shown}
                selected={selected}
                onFocus={show}
                onSelect={select}
                onHover={setHovered}
                onNext={next}
              />
            )}
            <p className="hint">
              Tap a time to draw the walk and see the place below. Wrong place? Tap <Icon name="next" />
              <span className="sr-only">the circular arrow</span> for the next nearest.
              {origins.length > 1 && (
                <>
                  {' '}
                  <Icon name="star" />
                  <span className="sr-only">A star</span> marks the closest in each row.
                </>
              )}
            </p>

            {selected && detail?.option && (
              <aside className="detail" aria-label="Selected place">
                <button
                  type="button"
                  className="close"
                  aria-label="Close selected place"
                  // detail is 0 when Enter or Space pressed the button.
                  onClick={(event) => closeDetail(event.detail === 0)}
                >
                  <Icon name="close" />
                </button>
                <h3>{detail.option.name}</h3>
                <p>
                  {ERRAND_LABELS[selected.errand]}, {minutesText(detail.option.seconds)} min from{' '}
                  {letter(selected.column)} · {detail.countWithin10} within 10 min
                </p>
                <dl>
                  <dt>Overture category</dt>
                  <dd>{detail.option.category.replaceAll('_', ' ')}</dd>
                  {detail.option.address && (
                    <>
                      <dt>Address</dt>
                      <dd>{detail.option.address}</dd>
                    </>
                  )}
                  <dt>Source</dt>
                  <dd>{detail.option.sources.join(', ') || 'not stated'}</dd>
                  {detail.option.confidence !== null && (
                    <>
                      <dt>Overture confidence</dt>
                      <dd>{Math.round(detail.option.confidence * 100)}%</dd>
                    </>
                  )}
                </dl>
              </aside>
            )}

            <div className="share">
              <button type="button" onClick={share}>
                Copy link
              </button>
              <span role="status">{shared}</span>
            </div>
          </section>
        )}

        <details className="errands">
          <summary>Choose errands ({errands.length})</summary>
          <div className="chips">
            {ERRAND_KEYS.map((key) => (
              <button type="button" key={key} aria-pressed={errands.includes(key)} onClick={() => toggleErrand(key)}>
                {ERRAND_LABELS[key]}
              </button>
            ))}
          </div>
        </details>

        <p className="honesty">
          Walking minutes on Overture&apos;s street and sidewalk network at {paceText(pace)}. Flat-ground estimate: SF
          hills, traffic lights and crossings can add time. Places come from open data and can be wrong or closed.
        </p>

        <footer>
          <p>
            Data: <a href="https://overturemaps.org/">Overture Maps Foundation</a>, release 2026-11-18.0 (places,
            addresses, transportation, divisions, base). Includes OpenStreetMap data ©{' '}
            <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL).{' '}
            <a href="https://docs.overturemaps.org/attribution/">Attribution details</a>.
          </p>
        </footer>
      </main>

      <section className="map-area" aria-label="Map view">
        <MapView
          origins={origins}
          focus={shown}
          recenter={recenter}
          walkshed={focused?.status === 'ok' ? focused.walkshed : undefined}
          path={activeOption?.path}
          destination={activeOption ? [activeOption.lon, activeOption.lat] : undefined}
          framed={detail?.option?.path}
          pending={pending}
          onPick={tapMap}
          onFocus={show}
        />
        {pending && (
          <div className="confirm" role="dialog" aria-label="Add this spot">
            <p>Add this spot as an address?</p>
            <button type="button" className="primary" onClick={confirmPin}>
              Add
            </button>
            <button type="button" onClick={() => setPending(undefined)}>
              Cancel
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
