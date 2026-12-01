/** Address and place search: the ARIA 1.2 combobox pattern. */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Match, SearchResult } from '../core/search';

interface Props {
  search(query: string): Promise<SearchResult>;
  onPick(match: Match): void;
  /** Set when no more addresses can be added: the box gives way to a hint. */
  full: boolean;
  count: number;
}

const MESSAGES = {
  intersection: 'Cross streets are not supported. Try a street address, or tap the map.',
  not_found: 'No match in San Francisco. Try a house number and street, or a place name.',
  empty: '',
};

export function SearchBox({ search, onPick, full, count }: Props) {
  const id = useId();
  const [text, setText] = useState('');
  const [matches, setMatches] = useState<Match[]>([]);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const latest = useRef(0);
  /** The text the listed suggestions answer; older ones must not be picked from the keyboard. */
  const answered = useRef('');
  /** Enter pressed before the suggestions arrived. */
  const wanted = useRef(false);

  const pick = (match: Match) => {
    latest.current++;
    wanted.current = false;
    setText('');
    setMatches([]);
    setOpen(false);
    setMessage('');
    onPick(match);
  };
  const pickRef = useRef(pick);
  pickRef.current = pick;

  useEffect(() => {
    const turn = ++latest.current;
    const show = (found: Match[], note: string) => {
      answered.current = text;
      setMatches(found);
      setActive(-1);
      setMessage(note);
      if (wanted.current && found.length > 0) pickRef.current(found[0]);
      wanted.current = false;
    };
    if (text.trim().length < 2) {
      show([], '');
      return;
    }
    const timer = setTimeout(() => {
      search(text).then(
        (result) => {
          if (turn !== latest.current) return;
          if (result.status === 'ok') show(result.matches, '');
          else show([], MESSAGES[result.reason]);
        },
        () => {
          if (turn === latest.current) show([], 'Search failed. Check your connection and type again.');
        },
      );
    }, 120);
    return () => clearTimeout(timer);
  }, [text, search]);

  const expanded = open && matches.length > 0;
  /** Whether the list answers what is typed now; it may stay on screen briefly when not. */
  const isFresh = () => answered.current === text;

  if (full) {
    return <p className="hint full-hint">Three addresses is the maximum. Remove one (×) to add another.</p>;
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!matches.length || !isFresh()) return;
      setOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((at) =>
        at < 0 ? (step > 0 ? 0 : matches.length - 1) : (at + step + matches.length) % matches.length,
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (expanded && isFresh()) pick(matches[Math.max(0, active)]);
      else wanted.current = text.trim().length >= 2;
    } else if (event.key === 'Escape') {
      wanted.current = false;
      if (expanded) setOpen(false);
      else setText('');
      setActive(-1);
    }
  };

  return (
    <div className="search">
      <label htmlFor={`${id}-input`}>
        {count === 0 ? 'Where might you live?' : 'Add another address to compare'}
      </label>
      <input
        id={`${id}-input`}
        role="combobox"
        aria-expanded={expanded}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${id}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        placeholder="SF address or place"
        value={text}
        onChange={(event) => {
          // New text: nothing is highlighted and no earlier Enter still counts.
          setActive(-1);
          wanted.current = false;
          setText(event.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        onFocus={() => setOpen(true)}
      />
      <ul id={`${id}-list`} role="listbox" aria-label="Suggestions" hidden={!expanded}>
        {expanded &&
          matches.map((match, i) => (
            <li
              key={`${match.label}-${match.lon}-${match.lat}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              // Keep focus in the input, so blur does not close the list first.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(match)}
            >
              <span>{match.label}</span>
              {match.park && <span className="tag">Park</span>}
            </li>
          ))}
      </ul>
      <p className="note" role="status">
        {message}
      </p>
    </div>
  );
}
