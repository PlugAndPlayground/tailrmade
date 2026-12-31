let loading: Promise<typeof import('maplibre-gl')> | undefined;

// MapLibre and its styles load on first use, so apps without a map pay nothing.
export function loadMapLibre(): Promise<typeof import('maplibre-gl')> {
  loading ??= Promise.all([
    import(/* webpackChunkName: "maplibre" */ 'maplibre-gl'),
    import(
      /* webpackChunkName: "maplibre" */ 'maplibre-gl/dist/maplibre-gl.css'
    ),
  ]).then(([module]) => {
    const library = (module as any).default ?? module;
    // Its worker is a separate file that the bundle must ship alongside.
    library.setWorkerUrl(
      new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href,
    );
    return library;
  });
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}
