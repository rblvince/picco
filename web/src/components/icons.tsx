/** One pictogram family: 24px grid, 1.75 stroke, round caps. Decorative unless given a label. */
const PATHS = {
  arrowLeft: 'M19 12H5m6-6-6 6 6 6',
  arrowRight: 'M5 12h14m-6-6 6 6-6 6',
  arrowUp: 'M12 19V5m-6 6 6-6 6 6',
  arrowDown: 'M12 5v14m-6-6 6 6 6-6',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6 6 18',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Zm9.5 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  scissors: 'M8.5 8.5 20 20M8.5 15.5 20 4M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  send: 'M21 3 10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5 21 3Z',
  captions: 'M3.5 5.5h17v13h-17zM7 13.5h4m2 0h4M7 10.5h2m2 0h6',
  pen: 'M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Zm9.5-13.5 4 4',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  download: 'M12 4v11m-5-5 5 5 5-5M5 20h14',
  reset: 'M4 4v6h6M4.5 15a8 8 0 1 0 1.9-8.3L4 10',
  redo: 'M20 4v6h-6M19.5 15a8 8 0 1 1-1.9-8.3L20 10',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  link: 'M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1',
  unlink: 'M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1M3 3l18 18',
  plane: 'M10.5 21 13 13.5 20.5 13a1.5 1.5 0 0 0 0-3L13 9.5 10.5 2H8.5l1.5 7.5-5 .5L3 7.5H1.5l1 4.5-1 4.5H3L5 14l5 .5L8.5 21Z',
  play: 'M7 4.5v15l12.5-7.5L7 4.5Z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  keyboard: 'M2.5 6.5h19v11h-19zM6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7.5 14h9',
} as const

export type IconName = keyof typeof PATHS

interface IconProps {
  readonly name: IconName
  readonly className?: string
  readonly label?: string
}

export function Icon({ name, className = 'size-4', label }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={PATHS[name]} />
    </svg>
  )
}

/** White pictogram on a black square: the wayfinding sign tile. */
export function Pictogram({ name, className = 'size-8' }: { readonly name: IconName; readonly className?: string }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-[3px] bg-sign-ink text-white ${className}`}>
      <Icon name={name} className="size-[60%]" />
    </span>
  )
}
