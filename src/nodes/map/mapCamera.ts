import type { Map } from 'maplibre-gl';
import { isSameView } from './mapData';

type View = { center: [number, number]; zoom: number };

// Input renders and trigger callbacks can arrive in either order. Keep the
// animated target until its input render arrives, so that render cannot jump
// to the destination in the middle of the flight.
export class MapCamera {
  private pending = false;
  private animatedView: View | undefined;

  constructor(
    private map: Pick<Map, 'getCenter' | 'getZoom' | 'jumpTo' | 'flyTo'>,
  ) {}

  beginCommand(): void {
    this.pending = true;
  }

  endCommand(): void {
    this.pending = false;
  }

  flyTo(view: View): void {
    this.endCommand();
    this.animatedView = view;
    this.map.flyTo(view);
  }

  followInputs(view: View): void {
    if (
      this.pending ||
      (this.animatedView && isSameView(this.animatedView, view))
    ) {
      return;
    }
    this.animatedView = undefined;
    const current = this.map.getCenter();
    if (
      !isSameView(
        { center: [current.lng, current.lat], zoom: this.map.getZoom() },
        view,
      )
    ) {
      this.map.jumpTo(view);
    }
  }
}
