// Single consistent 18x18 stroke-1.75 inline SVG icon set (zero emojis)
const svgWrap = (body: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  chevronDown: svgWrap(`<path d="m6 9 6 6 6-6"/>`),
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
};
