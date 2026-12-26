/**
 * Shows one video element wherever its node is drawn. A node can be drawn on
 * the canvas and on an app page at once, but there must be one player, or the
 * sound plays twice and the two run apart. The view in use holds the real
 * element with its controls, the others show a copy of its picture.
 */
export interface VideoView {
  /** Its element is empty; the video and the copy are put into it. */
  element: HTMLElement;
  inDashboard: boolean;
  /** The canvas node is being interacted with, so it needs the controls. */
  isInteractive: boolean;
}

interface MountedView extends VideoView {
  copy: HTMLCanvasElement;
  isOnScreen: boolean;
}

// the copy is a preview next to the real one: no need for its full size
const COPY_WIDTH = 640;

const priority = (view: MountedView): number => {
  if (view.isInteractive) return 3;
  if (!view.isOnScreen) return 0;
  return view.inDashboard ? 2 : 1;
};

export class VideoViews {
  private views: MountedView[] = [];
  private host?: MountedView;
  private observer?: IntersectionObserver;

  constructor(
    private readonly video: HTMLVideoElement,
    /** Where the video goes when it isn't shown anywhere. */
    private readonly park: () => void,
  ) {}

  add(view: VideoView): () => void {
    const copy = document.createElement('canvas');
    copy.width = 2;
    copy.height = 1;
    Object.assign(copy.style, { width: '100%', display: 'block' });
    copy.dataset.cy = 'video-copy';
    const mounted: MountedView = { ...view, copy, isOnScreen: true };
    this.views.push(mounted);
    // a page can be mounted in a closed drawer
    this.observer ??= new IntersectionObserver((entries) => {
      entries.forEach(({ target, isIntersecting }) => {
        const seen = this.views.find(({ element }) => element === target);
        if (seen) seen.isOnScreen = isIntersecting;
      });
      this.place();
    });
    this.observer.observe(view.element);
    this.place();
    return () => {
      this.observer?.unobserve(view.element);
      this.views = this.views.filter((other) => other !== mounted);
      copy.remove();
      this.place();
    };
  }

  /** Draws the current frame into the copies. */
  updateCopies(): void {
    const { videoWidth, videoHeight } = this.video;
    if (!videoWidth) return;
    const width = Math.min(COPY_WIDTH, videoWidth);
    const height = Math.max(1, Math.round((videoHeight * width) / videoWidth));
    this.views.forEach((view) => {
      if (view === this.host || !view.isOnScreen) return;
      if (view.copy.width !== width || view.copy.height !== height) {
        view.copy.width = width;
        view.copy.height = height;
      }
      view.copy.getContext('2d')?.drawImage(this.video, 0, 0, width, height);
    });
  }

  dispose(): void {
    this.observer?.disconnect();
    this.views.forEach(({ copy }) => copy.remove());
    this.views = [];
    this.host = undefined;
  }

  private place(): void {
    // the current one wins a tie, so the video doesn't move without a reason
    const best = this.views.reduce<MountedView | undefined>(
      (found, view) =>
        !found ||
        priority(view) > priority(found) ||
        (priority(view) === priority(found) && view === this.host)
          ? view
          : found,
      undefined,
    );
    const isLeavingView = this.host && !this.views.includes(this.host);
    // moving a full screen video would close it
    if (!isLeavingView && document.fullscreenElement === this.video) return;
    if (best !== this.host || !best) {
      this.host = best;
      if (best) {
        best.copy.remove();
        this.video.removeAttribute('style');
        Object.assign(this.video.style, { width: '100%', display: 'block' });
        best.element.appendChild(this.video);
      } else {
        this.park();
      }
    }
    this.views.forEach((view) => {
      if (view !== this.host && !view.copy.isConnected) {
        view.element.appendChild(view.copy);
      }
    });
    this.updateCopies();
  }
}
