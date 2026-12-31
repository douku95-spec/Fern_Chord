const paths = {
  home: "M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1Z",
  library: "M5 4v16M9 4v16M13 4.5l5.5 15M5 4h4M5 20h4",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
  moon: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z",
  previous: "M17.5 6v12L9 12ZM6.5 6v12",
  next: "M6.5 6v12l8.5-6ZM17.5 6v12",
  play: "M8 5.2v13.6L19 12Z",
  pause: "M8.5 5.5v13M15.5 5.5v13",
  pencil: "M4.5 19.5 6 15 16.5 4.5l3 3L9 18Z",
  search: "M10.5 4.5a6 6 0 1 0 0 12 6 6 0 1 0 0-12M15 15l4.5 4.5",
  close: "M6 6l12 12M18 6 6 18",
  check: "M5 12.5 10 17.5 19 7",
  trash: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5",
  keep: "M7 4.5h10v15l-5-4-5 4Z",
  retry: "M19 12a7 7 0 1 1-2.2-5.1M17.5 3v4.2h-4.2",
  plus: "M12 5.5v13M5.5 12h13",
  minus: "M5.5 12h13",
  hear: "M4.5 9.5v5h3.5l4.5 4v-13L8 9.5ZM16 9a4.2 4.2 0 0 1 0 6M18.5 6.5a7.8 7.8 0 0 1 0 11",
  clock: "M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 1 0 0-15M12 8v4.2l2.8 1.8",
  undo: "M9 5 4.5 9.5 9 14M5 9.5h8.5a5.5 5.5 0 0 1 0 11H10",
  redo: "M15 5l4.5 4.5L15 14M19 9.5h-8.5a5.5 5.5 0 0 0 0 11H14",
  loop: "M7 7h9.5a4 4 0 0 1 4 4v.5M17 17H7.5a4 4 0 0 1-4-4v-.5M10 4 7 7l3 3M14 14l3 3-3 3",
  mixer: "M6 4v8M6 16v4M12 4v3M12 11v9M18 4v10M18 18v2M3.8 14h4.4M9.8 9h4.4M15.8 16h4.4",
  download: "M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14",
  tools: "M4.5 7H12M16 7h3.5M4.5 12h3M11.5 12h8M4.5 17H13M17 17h2.5M14 5v4M9.5 10v4M15 15v4",
  hide: "M4 12s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5S4 12 4 12M12 9.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 1 0 0-4.4M5.5 19 18.5 5",
  up: "M6 14.5 12 9l6 5.5",
  down: "M6 9.5 12 15l6-5.5",
  timeline: "M4 6.5h9M8 12h12M4 17.5h12",
  grid: "M4.5 5.5h6.5v5.5H4.5ZM13.5 5.5H20v5.5h-6.5ZM4.5 13.5H11V19H4.5ZM13.5 13.5H20V19h-6.5Z",
} as const;

export function Icon({ name, size = 24 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={name === "play" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={name === "pause" ? 3.5 : 1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
