// Single consistent 18x18 stroke-1.75 inline SVG icon set (zero emojis)
const svgWrap = (body: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  menu: svgWrap(`<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>`),
  chevronDown: svgWrap(`<path d="m6 9 6 6 6-6"/>`),
  grid: svgWrap(
    `<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>`
  ),
  scores: svgWrap(
    `<path d="M6 19v-6"/><path d="M12 19V5"/><path d="M18 19v-9"/><path d="M3 19h18"/>`
  ),
  settings: svgWrap(
    `<path d="M4 7h10"/><circle cx="17" cy="7" r="2.5"/><path d="M20 17H10"/><circle cx="7" cy="17" r="2.5"/>`
  ),
  exit: svgWrap(
    `<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>`
  ),
  photo: svgWrap(
    `<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 15-4.5-4.5L7 20"/>`
  ),
  hapticsOn: svgWrap(
    `<rect x="7" y="4" width="10" height="16" rx="2"/><path d="M4 8v8"/><path d="M2 10v4"/><path d="M20 8v8"/><path d="M22 10v4"/>`
  ),
  hapticsOff: svgWrap(
    `<rect x="7" y="4" width="10" height="16" rx="2"/><path d="m3 3 18 18"/>`
  ),
  restart: svgWrap(
    `<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>`
  ),
  undo: svgWrap(
    `<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>`
  ),
  lift: svgWrap(
    `<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/><path d="M5 19h14"/>`
  ),
  plusSlot: svgWrap(
    `<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M12 9v6"/><path d="M9 12h6"/>`
  ),
  shuffle: svgWrap(
    `<path d="m16 3 4 4-4 4"/><path d="M4 7h16"/><path d="m8 21-4-4 4-4"/><path d="M20 17H4"/>`
  ),
  close: svgWrap(`<path d="M18 6 6 18"/><path d="m6 6 12 12"/>`),
  check: svgWrap(`<path d="M20 6 9 17l-5-5"/>`),
  star: svgWrap(
    `<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9Z"/>`
  ),
  feedback: svgWrap(
    `<path d="M21 14a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2Z"/>`
  ),
  calendar: svgWrap(
    `<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M3 10h18"/>`
  ),
  shield: svgWrap(
    `<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z"/>`
  ),
  copy: svgWrap(
    `<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`
  ),
  medal: svgWrap(
    `<circle cx="12" cy="14" r="6"/><path d="m8.5 8.5-2-5h11l-2 5"/>`
  ),
  eye: svgWrap(
    `<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>`
  ),
  fastForward: svgWrap(`<path d="m6 7 5 5-5 5"/><path d="m13 7 5 5-5 5"/>`),
};
