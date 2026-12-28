/** Line icons, drawn for a 24-unit square. */
const PATHS = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chevron: 'M6 9.5l6 6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  collapse: 'M4 5h16v14H4zM15 5v14M8 9l3 3-3 3',
  comment: 'M4 5h16v11H11l-5 4v-4H4z',
  compare: 'M4 5h16v14H4zM12 5v14',
  dark: 'M19 14.5A7.5 7.5 0 0 1 9.500 5 7.500 7.500 0 1 0 19 14.500z',
  expand: 'M4 5h16v14H4zM15 5v14M11 9l-3 3 3 3',
  export: 'M12 15V4M8 7.500L12 4l4 3.500M5 13v7h14v-7',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  ghost: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
  light: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.500v2.500M12 19v2.500M2.500 12H5M19 12h2.500M5.300 5.300L7 7M17 17l1.700 1.700M5.300 18.700L7 17M17 7l1.700-1.700',
  measure: 'M3 16.500L16.500 3 21 7.500 7.500 21zM7 12.500l2 2M10.500 9l2 2M14 5.500l2 2',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 5l12 7-12 7z',
  section: 'M5 8.500l7-4 7 4v7l-7 4-7-4zM3 20L21 4',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
