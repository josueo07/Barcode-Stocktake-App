/** Small line icons (SF Symbols feel) for quick actions and alerts. */
const PATHS = {
  boxes:
    'M12 2 17 5v6l-5 3-5-3V5zM7 5l5 3 5-3M12 8v6M7 11l-5 3v6l5 3 5-3v-6M2 14l5 3 5-3M7 17v6M17 11l5 3v6l-5 3-5-3M12 14l5 3 5-3M17 17v6',
  home: 'M2 11 12 3l10 8M5 10v11h5v-7h4v7h5V10',
  clipboard:
    'M9 5H6a2 2 0 0 0-2 2v13a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8 12h8M8 16h5',
  compare:
    'M6 9v5a3 3 0 0 0 3 3h5M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0M21 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  profile:
    'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M15 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0M5 19c2-6 12-6 14 0',
  bell: 'M5 16h14l-2-3V9a5 5 0 0 0-10 0v4zM10 19a2 2 0 0 0 4 0',
  chevron: 'm9 5 7 7-7 7',
  folder: 'M3 6h6l2 2h10v12H3zM8 14l2 2 5-5',
  plus: 'M12 5v14M5 12h14',
  scan: 'M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M8 8v8M11 8v8M14 8v8M17 8v8',
  chart: 'M4 20h16M7 16v-4M12 16V8M17 16v-6',
  people:
    'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M21 19v-1a4 4 0 0 0-3-3.9M15.5 4.1a3 3 0 0 1 0 5.8',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
  alert:
    'M12 9v4M12 17h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0',
  check: 'M20 6 9 17l-5-5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
