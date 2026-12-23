const paths = {
  robot: 'M3 21h18M6 21v-4h12v4M9 17l-3-6 4-4 6 3 3-4M16 10l3 2 2-2M10 7V4h4',
  dashboard: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  manual: 'M9 4v16M15 4v16M4 9h5M15 15h5M9 12h6',
  teach: 'M20 7H7a4 4 0 0 0 0 8h4M17 4l3 3-3 3M4 17h13a4 4 0 0 0 0-8h-4M7 14l-3 3 3 3',
  ai: 'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z',
  cube: 'm12 3 8 4.5v9L12 21l-8-4.5v-9zm0 9 8-4.5M12 12 4 7.5m8 4.5v9',
  camera: 'M3 7h12v10H3zM15 10l6-3v10l-6-3',
  conveyor: 'M5 9h14a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6zm1 3h.01M12 12h.01M18 12h.01M6 15v4m12-4v4',
  tasks: 'M5 5h14v16H5zM9 3h6v5H9zM9 12h6m-6 4h6',
  chart: 'M3 3v18h18M8 16v-5m5 5V7m5 9v-8',
  settings: 'm9 3-.9 3-3 .6L3 10l2 2-1 3 2.8 2.4 3.2-.4 2 4 3-1 .8-3 3.2-.8 2-3.2-2-2 .8-3-3-2-3 .4L12 3zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10',
  moon: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  plug: 'M9 3v5m6-5v5M6 8h12v3a6 6 0 0 1-6 6v4',
  play: 'm8 5 11 7-11 7z',
  pause: 'M9 5v14m6-14v14',
  stop: 'M6 6h12v12H6z',
  home: 'm3 11 9-8 9 8M6 10v10h12V10',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  clock: 'M12 7v5l3 2m6-2a9 9 0 1 0-18 0 9 9 0 0 0 18 0',
  refresh: 'M20 8a8 8 0 0 0-14-2L3 9m0-5v5h5m-4 7a8 8 0 0 0 14 2l3-3m0 5v-5h-5',
  check: 'm5 12 4 4L19 6',
  cross: 'm6 6 12 12M18 6 6 18',
}

export type IconName = keyof typeof paths

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
