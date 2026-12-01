/** The few icons the interface draws: one stroke, sized to the text around them. */
const PATHS = {
  close: 'M4 4l8 8M12 4l-8 8',
  next: 'M13 8a5 5 0 1 1-1.5-3.6M12 1.5v3.2H8.8',
  star: 'M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z',
};

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}
