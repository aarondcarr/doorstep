import type { LonLat } from '../core/geo';
import type { Origin } from '../core/url';
import type { Walkshed } from './types';

export interface MapProps {
  origins: Origin[];
  /** Column whose walkshed is shown. */
  focus: number;
  /** Rises each time the reader asks to see the focused address. */
  recenter: number;
  walkshed?: Walkshed;
  path?: LonLat[];
  destination?: LonLat;
  /**
   * The tapped cell's walk. The camera frames it when it changes, and only then:
   * hovering other cells draws their walks without moving the view.
   */
  framed?: LonLat[];
  /** A tapped spot still waiting to be confirmed. */
  pending?: LonLat;
  onPick(point: LonLat): void;
  /** An address marker was tapped. */
  onFocus(column: number): void;
}
