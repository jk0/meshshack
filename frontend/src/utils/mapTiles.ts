/**
 * The street map in the app's dark look: the default of the node map, and what
 * the small maps use. OpenStreetMap's tiles, darkened by `.dark-tiles` in
 * styles.css, since the providers of dark tiles want an API key.
 */
export const DARK_TILES = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  background: '#272f42',
  className: 'dark-tiles',
  maxZoom: 19,
};
