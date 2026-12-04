interface ImportMetaEnv {
  /** Base URL for the .pmtiles files; defaults to "/tiles". */
  readonly PUBLIC_TILES_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface HTMLElement {
  /** Test hook: MapCanvas puts its MapLibre map on its container element (read by e2e/). */
  __map?: import("maplibre-gl").Map;
}
