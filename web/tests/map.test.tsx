// @vitest-environment jsdom
/** The map component against a stand-in for MapLibre. */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MapProps } from '../src/app/mapProps';
import type { LonLat } from '../src/core/geo';
import { MapView } from '../src/map/MapView';

const { frame, markers } = vi.hoisted(() => ({ frame: vi.fn(), markers: [] as HTMLElement[] }));

vi.mock('../src/map/maplibre', () => ({
  loadMapLibre: async () => {
    const map = {
      on: () => {},
      once: (_: string, ready: () => void) => queueMicrotask(ready),
      remove: () => {},
      easeTo: () => {},
      triggerRepaint: () => {},
      getSource: () => ({ setData: () => {} }),
    };
    return {
      createMap: () => map,
      createMarker: (element: HTMLElement) => {
        document.body.append(element);
        markers.push(element);
        return { remove: () => element.remove() };
      },
      fit: () => {},
      frame: (_: unknown, points: LonLat[]) => frame(points),
    };
  },
}));

afterEach(() => {
  cleanup();
  frame.mockClear();
  markers.length = 0;
});

const WALK: LonLat[] = [[-122.4, 37.76], [-122.41, 37.77]];
const OTHER: LonLat[] = [[-122.4, 37.76], [-122.39, 37.75]];

const props: MapProps = {
  origins: [
    { lat: 37.76, lon: -122.4, label: 'First' },
    { lat: 37.75, lon: -122.41, label: 'Second' },
  ],
  focus: 0,
  recenter: 0,
  onPick: () => {},
  onFocus: () => {},
};

describe('map', () => {
  it('frames the selected walk once, not again after a hover', async () => {
    const selected = { path: WALK, destination: WALK[1], framed: WALK };
    const view = render(<MapView {...props} {...selected} />);
    await waitFor(() => expect(frame).toHaveBeenCalledTimes(1));
    // Hover another cell: its walk is drawn. Leave: the selected one returns.
    view.rerender(<MapView {...props} {...selected} path={OTHER} destination={OTHER[1]} />);
    view.rerender(<MapView {...props} {...selected} />);
    expect(frame).toHaveBeenCalledTimes(1);
    view.rerender(<MapView {...props} path={OTHER} destination={OTHER[1]} framed={OTHER} />);
    expect(frame).toHaveBeenCalledTimes(2);
  });

  it('turns an address marker into a button that does not tap the map', async () => {
    const onFocus = vi.fn();
    const onMapClick = vi.fn();
    render(<MapView {...props} onFocus={onFocus} />);
    await waitFor(() => expect(markers).toHaveLength(2));
    const second = markers[1];
    expect(second.tagName).toBe('BUTTON');
    expect(second.getAttribute('aria-label')).toBe('Show the walk from B');
    document.body.addEventListener('click', onMapClick);
    act(() => second.click());
    document.body.removeEventListener('click', onMapClick);
    expect(onFocus).toHaveBeenCalledWith(1);
    expect(onMapClick).not.toHaveBeenCalled();
  });
});
