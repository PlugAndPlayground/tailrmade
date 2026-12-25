import React, { useSyncExternalStore } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPStorage from '../../PPStorage';
import PPSocket from '../../classes/SocketClass';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import UpdateBehaviourClass from '../../classes/UpdateBehaviourClass';
import { NodeExecutionError } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import {
  NODE_TYPE_COLOR,
  SOCKET_TYPE,
  TRIGGER_TYPE_OPTIONS,
} from '../../utils/constants';
import { getWidgetControlProps } from '../../utils/nodeInteractivity';
import { constructLocalResourceId } from '../../utils/utils';
import { FileType } from '../datatypes/fileType';
import { JSONType } from '../datatypes/jsonType';
import { MediaStreamType, isMediaStream } from '../datatypes/mediaStreamType';
import { NumberType } from '../datatypes/numberType';
import { StringType } from '../datatypes/stringType';
import { TriggerType } from '../datatypes/triggerType';
import { pushOutputs } from './livePush';
import { MediaRecording } from './mediaRecording';
import { isProblem, mediaDetails } from './mediaHelpers';
import { mediaBodyGrabThroughSx } from './mediaStatusOverlay';
import {
  formatDuration,
  pickRecordingFormat,
  recordingFileName,
  resourceTitle,
} from './recordingHelpers';

export const recordVideoName = 'Video stream';
export const recordAudioName = 'Audio stream';
export const recordStartName = 'Start';
export const recordStopName = 'Stop';
export const recordMaxDurationName = 'Max duration (s)';
export const recordNameName = 'Name';
// Hidden: outputs aren't saved with an app, so the recording to offer again
// after a reload is remembered here.
export const recordLastName = 'Last recording';

export const recordResourceName = 'Resource ID';
export const recordDoneName = 'Done';
export const recordDetailsName = 'Details';

const DEFAULT_MAX_SECONDS = 300;

type RecordStatus = 'idle' | 'recording' | 'saving' | 'unsupported' | 'error';

interface SavedRecording {
  resourceId: string;
  duration: number;
  format: string;
}

interface RecordView {
  status: RecordStatus;
  elapsedMs: number;
  message?: string;
  last?: SavedRecording;
}

// getDefaultIO runs from the base constructor, before the node has a view
const describeRecording = (view: RecordView | undefined) =>
  mediaDetails(view?.status ?? 'idle', view?.message, {
    name: view?.last ? resourceTitle(view.last.resourceId) : null,
    duration: view?.last?.duration ?? 0,
    format: view?.last?.format ?? null,
  });

const isSavedRecording = (value: unknown): value is SavedRecording =>
  typeof (value as SavedRecording | null)?.resourceId === 'string' &&
  Boolean((value as SavedRecording).resourceId);

const canRecord = (): boolean => typeof MediaRecorder !== 'undefined';

// Safari, and every browser on iPhone and iPad
const prefersMp4 = (): boolean => /apple/i.test(navigator.vendor ?? '');

export class Recorder extends HybridNode2 {
  private recording?: MediaRecording;
  private view: RecordView = {
    status: canRecord() ? 'idle' : 'unsupported',
    elapsedMs: 0,
  };
  private viewListeners = new Set<() => void>();
  private checkedLast = false;
  // the message is about a source that was off: gone once it's on
  private missingSource = false;
  private doneCount = 0;

  subscribeView = (listener: () => void): (() => void) => {
    this.viewListeners.add(listener);
    return () => this.viewListeners.delete(listener);
  };

  getView = (): RecordView => this.view;

  private updateView(change: Partial<RecordView>): void {
    this.view = { ...this.view, ...change };
    this.viewListeners.forEach((listener) => listener());
  }

  public getName(): string {
    return 'Record';
  }

  public getDescription(): string {
    return 'Records a camera, a microphone or both into a video or audio file kept in your browser';
  }

  public getDocs(): string {
    return `Wire **Stream** from Webcam into **Video stream**, **Stream** from Microphone into **Audio stream**, or both for a video with sound. Then trigger **Start** and **Stop**, or use the button on the node.

- **Resource ID** is the finished recording, the same kind of value a dropped file has. Wire it into Video player, Audio player or Decode audio.
- **Done** counts up after each recording is saved and the nodes wired to it have run, so it can trigger the next step.
- **Details** has the status and a message to show, and the finished recording's name, duration in seconds and format: video/mp4 or audio/mp4 in Safari, video/webm or audio/webm in most other browsers. Its status is one of idle, recording, saving, unsupported or error.

It stops by itself after **Max duration (s)** (0 for no limit), and when a wired camera or microphone goes off, including when the tab is hidden while the camera records. What was recorded until then is kept, also when the node is removed. Closing the tab loses a recording that is still running.

Recordings stay in the browser of whoever made them. A shared app doesn't carry them: everyone who opens it records their own. Each recording is a new file, named after **Name** and the time; delete old ones in the file list of a player's settings.`;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.TRANSFORM);
  }

  public getUpdateBehaviour(): UpdateBehaviourClass {
    return new UpdateBehaviourClass(true, true, false, 1000, this);
  }

  public getDefaultNodeWidth(): number {
    return 240;
  }

  public getDefaultNodeHeight(): number {
    return Math.max(this.getMinNodeHeight(), 120);
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(SOCKET_TYPE.IN, recordVideoName, new MediaStreamType()),
      new PPSocket(SOCKET_TYPE.IN, recordAudioName, new MediaStreamType()),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        recordStartName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'startRecording'),
        0,
      ),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        recordStopName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'stopRecording'),
        0,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        recordMaxDurationName,
        new NumberType(false, 0, 3600),
        DEFAULT_MAX_SECONDS,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        recordNameName,
        new StringType(),
        'Recording',
        false,
      ),
      new PPSocket(SOCKET_TYPE.IN, recordLastName, new JSONType(), null, false),
      new PPSocket(SOCKET_TYPE.OUT, recordResourceName, new FileType(), ''),
      // counts up, so that a trigger input wired to it fires
      new PPSocket(
        SOCKET_TYPE.OUT,
        recordDoneName,
        new NumberType(true),
        0,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        recordDetailsName,
        new JSONType(),
        describeRecording(this.view),
        false,
      ),
    ];
  }

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    // a source going off re-runs this node, its stream's tracks ended
    this.recording?.stopIfSourceEnded();
    await this.restoreLast(input[recordLastName]);
    if (this.missingSource && typeof this.getTracks() !== 'string') {
      this.missingSource = false;
      this.updateView({ status: 'idle', message: undefined });
    }
    const { last, status, message } = this.view;
    if (isProblem(status)) {
      this.setStatus(new NodeExecutionError(message ?? status));
    }
    output[recordResourceName] = last?.resourceId ?? '';
    output[recordDoneName] = this.doneCount;
    output[recordDetailsName] = describeRecording(this.view);
    await super.onExecute(input, output);
  }

  /** Once per session: the recording made before a reload, if it's still here. */
  private async restoreLast(saved: unknown): Promise<void> {
    if (this.checkedLast) return;
    this.checkedLast = true;
    if (this.view.last || !isSavedRecording(saved)) return;
    // an app from someone else names a recording this browser never had
    if (!(await PPStorage.getInstance().hasResource(saved.resourceId))) return;
    if (!this.view.last) this.updateView({ last: saved });
  }

  /** The tracks to record, or a message saying what is missing. */
  private getTracks(): MediaStreamTrack[] | string {
    const tracks: MediaStreamTrack[] = [];
    const sources = [
      { name: recordVideoName, kind: 'video', device: 'camera' },
      { name: recordAudioName, kind: 'audio', device: 'microphone' },
    ];
    for (const { name, kind, device } of sources) {
      const stream = this.getInputData(name);
      const live = isMediaStream(stream)
        ? stream
            .getTracks()
            .filter(
              (track) => track.kind === kind && track.readyState === 'live',
            )
        : [];
      // recording on without a wired source would lose it unnoticed
      if (!live.length && this.getInputSocketByName(name)?.hasLink()) {
        return `Nothing comes in on ${name} yet. Turn the ${device} on first.`;
      }
      tracks.push(...live);
    }
    return tracks.length
      ? tracks
      : 'Wire Stream from a Webcam or Microphone node in first.';
  }

  startRecording = async (): Promise<void> => {
    if (this.destroyed || this.recording) return;
    if (!canRecord()) {
      await this.fail("This browser can't record.", 'unsupported');
      return;
    }
    const tracks = this.getTracks();
    if (typeof tracks === 'string') {
      this.missingSource = true;
      await this.fail(tracks);
      return;
    }
    let recording: MediaRecording;
    try {
      recording = new MediaRecording({
        tracks,
        mimeType: pickRecordingFormat(
          tracks.some((track) => track.kind === 'video'),
          prefersMp4(),
          (mimeType) => MediaRecorder.isTypeSupported(mimeType),
        ),
        maxDurationMs:
          Math.max(0, Number(this.getInputData(recordMaxDurationName)) || 0) *
          1000,
        onTick: (elapsedMs) => this.updateView({ elapsedMs }),
      });
    } catch (error) {
      await this.fail(`Recording could not start. ${errorText(error)}`);
      return;
    }
    this.recording = recording;
    this.missingSource = false;
    this.updateView({ status: 'recording', elapsedMs: 0, message: undefined });
    // the name it had when it started, whatever happens to the node meanwhile
    void this.save(recording, this.getInputData(recordNameName));
    await this.executeOptimizedChain();
  };

  /** The Stop trigger and button; the rest happens in save(). */
  stopRecording = async (): Promise<void> => {
    this.recording?.stop();
  };

  private async fail(
    message: string,
    status: RecordStatus = 'error',
  ): Promise<void> {
    this.updateView({ status, message });
    if (!this.destroyed) await this.executeOptimizedChain();
  }

  // runs to the end even if the node is removed meanwhile: the take is kept
  private async save(recording: MediaRecording, name: unknown): Promise<void> {
    try {
      const { blob, durationMs, format } = await recording.finished;
      this.updateView({ status: 'saving' });
      if (!this.destroyed) {
        this.setOutputData(recordDetailsName, describeRecording(this.view));
        pushOutputs(this, [recordDetailsName]);
      }
      const fileName = recordingFileName(name, format, new Date());
      const resourceId = constructLocalResourceId(fileName, blob.size);
      const stored = await PPStorage.getInstance().storeResource(
        resourceId,
        blob.size,
        blob,
        fileName,
      );
      if (!stored) {
        throw new Error('The browser may be out of storage space.');
      }
      const last: SavedRecording = {
        resourceId,
        duration: Math.round(durationMs) / 1000,
        format,
      };
      this.recording = undefined;
      this.updateView({ status: 'idle', last });
      if (this.destroyed) return;
      this.setInputData(recordLastName, last);
      await this.executeOptimizedChain();
      // last, so that whatever it triggers finds the recording in place
      this.doneCount += 1;
      this.setOutputData(recordDoneName, this.doneCount);
      pushOutputs(this, [recordDoneName]);
    } catch (error) {
      console.warn('Recording failed', error);
      this.recording = undefined;
      await this.fail(`The recording could not be saved. ${errorText(error)}`);
    }
  }

  onRemoved(): void {
    super.onRemoved();
    this.recording?.stop();
    this.viewListeners.clear();
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<Recorder>,
  ): React.ReactElement {
    return <RecordBody {...props} />;
  }
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const RecordBody: React.FC<HybridWidgetContentProps<Recorder>> = ({
  node,
  inDashboard,
}) => {
  const { status, elapsedMs, message, last } = useSyncExternalStore(
    node.subscribeView,
    node.getView,
  );
  const recording = status === 'recording';
  const caption =
    message ??
    (recording
      ? undefined
      : status === 'saving'
        ? 'Saving…'
        : status === 'unsupported'
          ? "This browser can't record."
          : last
            ? `${formatDuration(last.duration)} · ${resourceTitle(last.resourceId)}`
            : 'Nothing recorded yet');

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Box
        sx={{
          width: '100%',
          height: '100%',
          bgcolor: '#111',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 1,
          p: 1,
          boxSizing: 'border-box',
          ...mediaBodyGrabThroughSx(Boolean(inDashboard)),
        }}
      >
        {recording && (
          <Box
            data-cy="record-elapsed"
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              color: '#fff',
            }}
          >
            <Box
              sx={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                bgcolor: '#ff3b30',
                boxShadow: '0 0 4px #ff3b30',
              }}
            />
            <Typography variant="body2">
              {formatDuration(elapsedMs / 1000)}
            </Typography>
          </Box>
        )}
        <Button
          variant="contained"
          size="small"
          color={recording ? 'error' : 'primary'}
          disabled={status === 'saving' || status === 'unsupported'}
          data-cy="record-toggle"
          {...getWidgetControlProps()}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            void (recording ? node.stopRecording() : node.startRecording());
          }}
        >
          {recording ? 'Stop' : 'Record'}
        </Button>
        {caption && (
          <Typography
            variant="caption"
            data-cy="record-caption"
            title={caption}
            noWrap={!message}
            sx={{
              maxWidth: '100%',
              textAlign: 'center',
              color: message ? '#ff8a80' : '#bbb',
            }}
          >
            {caption}
          </Typography>
        )}
      </Box>
    </ErrorBoundary>
  );
};
