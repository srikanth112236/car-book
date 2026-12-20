import { MapTileConfig, MapTileProvider } from './provider.interfaces';

/** Dev map provider: no live tiles, explicitly labelled placeholder. */
export class DevMapTileProvider implements MapTileProvider {
  readonly name = 'dev-map';
  readonly live = false;
  readonly devMode = true;

  config(): MapTileConfig {
    return {
      provider: this.name,
      styleUrl: null,
      attribution: 'Development placeholder - live map tiles are not configured',
      offlinePlaceholder: true,
      devMode: true,
    };
  }
}
