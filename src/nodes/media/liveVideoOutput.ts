import * as PIXI from 'pixi.js';
import PPGraph from '../../classes/GraphClass';
import type PPNode from '../../classes/NodeClass';
import { DeferredPixiTypeInterface } from '../datatypes/deferredPixiType';
import { LivePush } from './livePush';

// without requestVideoFrameCallback we can't see new frames, so cap the guess
const FALLBACK_FRAME_MS = 1000 / 30;

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/** What exists while a video is attached: its frame loop and its texture. */
interface LiveVideo {
  video: FrameCallbackVideo;
  // internal: only ever drawn into the node's output texture
  texture: PIXI.Texture;
  sprite: PIXI.Sprite;
  frameHandle?: number;
  frameKind?: 'video' | 'animation';
  lastFallbackFrame: number;
  onSize: () => void;
}

interface LiveVideoOptions {
  graphicsName: string;
  textureName: string;
  isMirrored?: () => boolean;
  /** The picture's size became known or changed. */
  onSize?: () => void;
  /** Once per new frame, whether or not anything is wired. */
  onFrame?: () => void;
}

/** Safari pauses media elements that aren't in the document. */
export const parkVideo = (video: HTMLVideoElement): void => {
  Object.assign(video.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: '1px',
    height: '1px',
    opacity: '0',
    pointerEvents: 'none',
  });
  document.body.appendChild(video);
};

/**
 * The live Graphics and Texture outputs of a node with a playing video, such
 * as Webcam and Video player. Each new frame is copied into textures that live
 * as long as the node, and the nodes wired to them run.
 */
export class LiveVideoOutput {
  private live?: LiveVideo;
  private readonly push: LivePush;
  // What Texture hands out. It lives as long as the node, so nothing
  // downstream ever holds a texture that was destroyed under it: each frame is
  // copied in (mirrored if asked), and it's black while there is no video.
  private outputTexture?: PIXI.RenderTexture;
  // Graphics is drawn by other renderers too (each Pixi widget on an app
  // page has its own WebGL context), which can't read a RenderTexture's
  // pixels: it gets a canvas copy instead, made only while it's wired
  private graphicsTexture?: PIXI.Texture<PIXI.CanvasSource>;
  private graphicsStale = true;
  private disposed = false;

  constructor(
    private readonly node: PPNode,
    private readonly options: LiveVideoOptions,
  ) {
    this.push = new LivePush(node, [options.graphicsName, options.textureName]);
  }

  get framesPushed(): number {
    return this.push.pushed;
  }

  get framesSkipped(): number {
    return this.push.skipped;
  }

  get video(): HTMLVideoElement | undefined {
    return this.live?.video;
  }

  /** Whether there is a picture to show yet. */
  get hasPicture(): boolean {
    return Boolean(this.live?.video.videoWidth);
  }

  attach(element: HTMLVideoElement): void {
    this.detach();
    const video = element as FrameCallbackVideo;
    // our own source: Pixi's loader would call video.load() and its ticker
    // would update on its own; the frame loop below does both instead
    const source = new PIXI.VideoSource({
      resource: video,
      autoLoad: false,
      autoPlay: false,
    });
    source.autoUpdate = false;
    const texture = new PIXI.Texture({ source });
    const live: LiveVideo = {
      video,
      texture,
      sprite: new PIXI.Sprite(texture),
      lastFallbackFrame: 0,
      onSize: () => {
        if (this.live !== live || !video.videoWidth) return;
        source.resize(video.videoWidth, video.videoHeight);
        this.options.onSize?.();
      },
    };
    this.live = live;
    video.addEventListener('loadedmetadata', live.onSize);
    video.addEventListener('resize', live.onSize);
    this.scheduleFrame(live);
  }

  detach(): void {
    const live = this.live;
    if (!live) return;
    this.live = undefined;
    this.cancelFrame(live);
    live.video.removeEventListener('loadedmetadata', live.onSize);
    live.video.removeEventListener('resize', live.onSize);
    live.sprite.destroy();
    live.texture.destroy(true);
    this.clearTexture();
  }

  dispose(): void {
    this.detach();
    this.disposed = true;
    this.outputTexture?.destroy(true);
    this.outputTexture = undefined;
    this.graphicsTexture?.destroy(true);
    this.graphicsTexture = undefined;
  }

  /** Brings both outputs up to date, for when the node itself runs. */
  refresh(): void {
    const live = this.live;
    if (!live?.video.videoWidth) {
      this.clearTexture();
      return;
    }
    // a video that only knows its size has no pixels to upload yet
    if (live.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      live.texture.source.update();
    }
    this.copyToTexture(live);
    this.copyToGraphics(live);
  }

  getTexture(): PIXI.RenderTexture {
    if (!this.outputTexture || this.outputTexture.destroyed) {
      this.outputTexture = PIXI.RenderTexture.create({ width: 2, height: 2 });
      this.clearTexture();
    }
    return this.outputTexture;
  }

  getGraphics(): DeferredPixiTypeInterface {
    return {
      drawFunction: async (container, position) =>
        this.draw(container, position),
    };
  }

  private get mirrored(): boolean {
    return this.options.isMirrored?.() ?? false;
  }

  private scheduleFrame(live: LiveVideo): void {
    if (typeof live.video.requestVideoFrameCallback === 'function') {
      live.frameKind = 'video';
      live.frameHandle = live.video.requestVideoFrameCallback(() =>
        this.onFrame(live),
      );
    } else {
      live.frameKind = 'animation';
      live.frameHandle = requestAnimationFrame((now) => {
        if (now - live.lastFallbackFrame < FALLBACK_FRAME_MS - 2) {
          this.scheduleFrame(live);
          return;
        }
        live.lastFallbackFrame = now;
        this.onFrame(live);
      });
    }
  }

  private cancelFrame(live: LiveVideo): void {
    if (live.frameHandle === undefined) return;
    if (live.frameKind === 'video') {
      live.video.cancelVideoFrameCallback?.(live.frameHandle);
    } else {
      cancelAnimationFrame(live.frameHandle);
    }
    live.frameHandle = undefined;
  }

  /** Once per new video frame (at most once per display frame). */
  private onFrame(live: LiveVideo): void {
    live.frameHandle = undefined;
    if (this.live !== live || this.disposed) return;
    this.scheduleFrame(live);
    if (!live.video.videoWidth) return;
    this.graphicsStale = true;
    this.options.onFrame?.();
    if (!this.push.hasListeners()) {
      // a paused video sends no more frames: have this one ready for whatever
      // gets wired up next
      if (live.video.paused) this.refresh();
      return;
    }
    if (this.push.busy) {
      // the chain is still on the last frame: skip this one, don't queue it
      this.push.skipped += 1;
      return;
    }
    live.texture.source.update();
    this.copyToTexture(live);
    this.copyToGraphics(live);
    this.push.push();
  }

  private copyToTexture(live: LiveVideo): void {
    const target = this.getTexture();
    const { videoWidth: width, videoHeight: height } = live.video;
    if (target.width !== width || target.height !== height) {
      target.resize(width, height);
    }
    const mirror = this.mirrored;
    live.sprite.scale.set(mirror ? -1 : 1, 1);
    live.sprite.x = mirror ? width : 0;
    PPGraph.currentGraph.app.renderer.render({
      container: live.sprite,
      target,
      clear: true,
    });
  }

  private clearTexture(): void {
    if (!this.outputTexture || this.outputTexture.destroyed) return;
    PPGraph.currentGraph.app.renderer.render({
      container: new PIXI.Container(),
      target: this.outputTexture,
      clear: true,
      clearColor: [0, 0, 0, 1],
    });
  }

  private getGraphicsTexture(): PIXI.Texture<PIXI.CanvasSource> {
    if (!this.graphicsTexture || this.graphicsTexture.destroyed) {
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 2;
      this.graphicsTexture = new PIXI.Texture({
        source: new PIXI.CanvasSource({ resource: canvas }),
      });
    }
    return this.graphicsTexture;
  }

  private copyToGraphics(live: LiveVideo): void {
    const { graphicsName } = this.options;
    if (!this.node.getOutputSocketByName(graphicsName)?.hasLink()) return;
    const source = this.getGraphicsTexture().source;
    const { videoWidth: width, videoHeight: height } = live.video;
    if (source.width !== width || source.height !== height) {
      source.resize(width, height, 1);
    }
    const context = source.resource.getContext('2d');
    if (!context) return;
    const mirror = this.mirrored;
    context.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? width : 0, 0);
    context.drawImage(live.video, 0, 0, width, height);
    context.setTransform(1, 0, 0, 1, 0, 0);
    source.update();
    this.graphicsStale = false;
  }

  private draw(container: PIXI.Container, position?: PIXI.PointData): void {
    const live = this.live;
    if (!live?.video.videoWidth) return;
    // wired since the last frame: fill it now rather than draw an old one
    if (this.graphicsStale) this.copyToGraphics(live);
    const sprite = new PIXI.Sprite(this.getGraphicsTexture());
    // where a parent such as Combine objects places it: its layout and padding
    sprite.position.set(position?.x ?? 0, position?.y ?? 0);
    container.addChild(sprite);
  }
}
