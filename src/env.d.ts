interface ImportMetaEnv {
  /** Base URL for the .pmtiles files; defaults to "/tiles". */
  readonly PUBLIC_TILES_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
