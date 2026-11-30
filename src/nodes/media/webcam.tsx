import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Box, Typography } from '@mui/material';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPSocket from '../../classes/SocketClass';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import UpdateBehaviourClass from '../../classes/UpdateBehaviourClass';
import { CameraRisk, NodeRisk } from '../../classes/NodeRisk';
import { NodeExecutionError, PNPSuccess } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import {
  NODE_TYPE_COLOR,
  SOCKET_TYPE,
  TRIGGER_TYPE_OPTIONS,
} from '../../utils/constants';
import { nextVideoFrame } from '../../services/CaptureService';
import {
  CAMERA_RESOLUTIONS,
  DEFAULT_DEVICE_LABEL,
  buildVideoConstraints,
} from '../../utils/mediaInput';
import { BooleanType } from '../datatypes/booleanType';
import { DynamicEnumType } from '../datatypes/dynamicEnumType';
import { EnumType } from '../datatypes/enumType';
import { ImageType } from '../datatypes/imageType';
import { JSONType } from '../datatypes/jsonType';
import { TriggerType } from '../datatypes/triggerType';
import { MediaInputController } from './mediaInputController';

const activeName = 'Active';
const cameraName = 'Camera';
const resolutionName = 'Resolution';
const mirrorName = 'Mirror';
const captureName = 'Capture';
const imageOutputName = 'Image';
const detailsOutputName = 'Details';

// a webcam photo is a photo: jpeg is a tenth of the png size at no visible cost
const SNAPSHOT_TYPE = 'image/jpeg';
const SNAPSHOT_QUALITY = 0.92;

export class Webcam extends HybridNode2 {
  private mediaController?: MediaInputController;
  // the node's own <video> for snapshots, so capturing works while the node
  // is off screen and its widget is not rendered
  private captureVideo?: HTMLVideoElement;

  get media(): MediaInputController {
    this.mediaController ??= new MediaInputController(
      'camera',
      (deviceId, resolution) => ({
        video: buildVideoConstraints(deviceId, resolution),
        audio: false,
      }),
    );
    return this.mediaController;
  }

  public getName(): string {
    return 'Webcam';
  }

  public getDescription(): string {
    return 'Show your camera live and take pictures with it.';
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getRisks(): NodeRisk[] {
    return [new CameraRisk()];
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.INPUT);
  }

  getShowLabels(): boolean {
    return false;
  }

  public getUpdateBehaviour(): UpdateBehaviourClass {
    // turn on the interval to take a picture every so often
    return new UpdateBehaviourClass(true, true, false, 1000, this);
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(SOCKET_TYPE.IN, activeName, new BooleanType(), true),
      new PPSocket(
        SOCKET_TYPE.IN,
        cameraName,
        new DynamicEnumType(
          () => this.media.getDeviceOptions(),
          () => void this.executeOptimizedChain(),
        ),
        DEFAULT_DEVICE_LABEL,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        resolutionName,
        new EnumType(CAMERA_RESOLUTIONS.map(({ text }) => ({ text }))),
        CAMERA_RESOLUTIONS[1].text,
        false,
      ),
      new PPSocket(SOCKET_TYPE.IN, mirrorName, new BooleanType(), true, false),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        captureName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text),
        undefined,
      ),
      new PPSocket(SOCKET_TYPE.OUT, imageOutputName, new ImageType()),
      new PPSocket(SOCKET_TYPE.OUT, detailsOutputName, new JSONType()),
    ];
  }

  public getMinNodeWidth(): number {
    return 160;
  }

  public getMinNodeHeight(): number {
    return 90;
  }

  public getDefaultNodeWidth(): number {
    return 320;
  }

  public getDefaultNodeHeight(): number {
    return 180;
  }

  private wasLive = false;

  private onMediaChange = (): void => {
    const live = this.media.status === 'live';
    // the first picture once the camera comes up, after a non-blocking start
    if (live && !this.wasLive && !this.destroyed) {
      void this.executeOptimizedChain();
    }
    if (this.media.status === 'error') {
      this.setStatus(new NodeExecutionError(this.media.error ?? ''));
    }
    this.wasLive = live;
  };

  private unsubscribeMedia?: () => void;

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    await super.onExecute(input, output);
    this.unsubscribeMedia ??= this.media.subscribe(this.onMediaChange);

    this.media.apply(
      Boolean(input[activeName]),
      input[cameraName] as string,
      input[resolutionName] as string,
    );

    if (this.media.status === 'error') {
      this.setStatus(new NodeExecutionError(this.media.error ?? ''));
      return;
    }
    if (this.media.status !== 'live') return;

    try {
      const snapshot = await this.takeSnapshot(Boolean(input[mirrorName]));
      output[imageOutputName] = snapshot.dataURL;
      output[detailsOutputName] = {
        width: snapshot.width,
        height: snapshot.height,
        camera: this.media.stream?.getVideoTracks()[0]?.label,
        timestamp: new Date().toISOString(),
      };
      this.setStatus(new PNPSuccess());
    } catch (error) {
      this.setStatus(
        new NodeExecutionError(
          `Taking a picture failed. ${(error as Error).message}`,
        ),
      );
    }
  }

  private async takeSnapshot(
    mirror: boolean,
  ): Promise<{ dataURL: string; width: number; height: number }> {
    const stream = this.media.stream!;
    this.captureVideo ??= Object.assign(document.createElement('video'), {
      muted: true,
      playsInline: true,
    });
    const video = this.captureVideo;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
      await video.play();
    }
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await nextVideoFrame(video);
    }
    if (!video.videoWidth) throw new Error('The camera delivered no picture.');

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d')!;
    // the picture matches what the preview shows
    if (mirror) {
      context.translate(canvas.width, 0);
      context.scale(-1, 1);
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return {
      dataURL: canvas.toDataURL(SNAPSHOT_TYPE, SNAPSHOT_QUALITY),
      width: canvas.width,
      height: canvas.height,
    };
  }

  onRemoved(): void {
    super.onRemoved();
    this.unsubscribeMedia?.();
    this.mediaController?.dispose();
    if (this.captureVideo) {
      this.captureVideo.srcObject = null;
      this.captureVideo = undefined;
    }
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<Webcam>,
  ): React.ReactElement {
    return <WebcamView {...props} />;
  }
}

const statusText = (status: string, error?: string): string | undefined => {
  switch (status) {
    case 'off':
      return 'Camera is off';
    case 'starting':
      return 'Starting camera…';
    case 'error':
      return error;
    default:
      return undefined;
  }
};

const WebcamView: React.FC<HybridWidgetContentProps<Webcam>> = ({
  node,
  ...props
}) => {
  const media = node.media;
  const { status, stream, error } = useSyncExternalStore(
    media.subscribe,
    media.getSnapshot,
  );
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== (stream ?? null)) video.srcObject = stream ?? null;
    if (stream) video.play().catch(() => {});
  }, [stream]);

  const message = statusText(status, error);

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Box
        sx={{
          position: 'relative',
          width: '100%',
          height: '100%',
          bgcolor: '#000',
          overflow: 'hidden',
        }}
      >
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          style={{
            display: stream ? 'block' : 'none',
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            transform: props[mirrorName] ? 'scaleX(-1)' : undefined,
            pointerEvents: 'none',
          }}
        />
        {message && (
          <Typography
            variant="body2"
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              p: 2,
              color: status === 'error' ? '#ff8a80' : '#bbb',
            }}
          >
            {message}
          </Typography>
        )}
      </Box>
    </ErrorBoundary>
  );
};
