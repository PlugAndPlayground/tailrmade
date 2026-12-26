import {
  codecName,
  findRequestProblem,
  FRAME_MODES,
  FrameRequest,
  parseTimes,
  planFrameTimes,
} from '../../../src/nodes/media/videoFramesPlan';
import { scaledSize } from '../../../src/nodes/media/stillImageFormat';
import {
  playerMessage,
  playerStatus,
} from '../../../src/nodes/media/mediaHelpers';

const request = (change: Partial<FrameRequest> = {}): FrameRequest => ({
  mode: FRAME_MODES.count,
  count: 5,
  interval: 1,
  times: [],
  start: 0,
  end: 0,
  maxFrames: 0,
  scale: 0.5,
  ...change,
});

describe('planning which frames to take', () => {
  it('spreads a count from the first frame to the last', () => {
    expect(planFrameTimes(request(), 8).times).toEqual([0, 2, 4, 6, 8]);
    expect(
      planFrameTimes(request({ count: 3, start: 2, end: 6 }), 8).times,
    ).toEqual([2, 4, 6]);
    expect(planFrameTimes(request({ count: 1, start: 3 }), 8).times).toEqual([
      3,
    ]);
    expect(planFrameTimes(request({ count: 0 }), 8).times).toHaveLength(1);
  });

  it('steps through a range without drifting or running over', () => {
    const { times, limited } = planFrameTimes(
      request({ mode: FRAME_MODES.interval, interval: 0.1 }),
      10,
    );
    expect(times).toHaveLength(100);
    expect(times[99]).toBeCloseTo(9.9, 9);
    expect(limited).toBe(false);
  });

  it('says when Max frames cut it short', () => {
    const plan = planFrameTimes(
      request({ mode: FRAME_MODES.interval, interval: 1, maxFrames: 4 }),
      10,
    );
    expect(plan).toEqual({ times: [0, 1, 2, 3], limited: true });
  });

  it('keeps an empty step or a range past the end from running away', () => {
    expect(
      planFrameTimes(
        request({ mode: FRAME_MODES.interval, interval: 0, maxFrames: 7 }),
        1,
      ).times,
    ).toHaveLength(7);
    expect(
      planFrameTimes(request({ count: 2, start: 50, end: 60 }), 8).times,
    ).toEqual([8, 8]);
  });

  it('takes given times in their order, texts included', () => {
    expect(parseTimes([3, '1.5', null, 'x', '', -2])).toEqual([3, 1.5, 0]);
    expect(
      planFrameTimes(request({ mode: FRAME_MODES.times, times: [3, 1] }), 8)
        .times,
    ).toEqual([3, 1]);
  });

  it('explains a request that makes no sense', () => {
    expect(findRequestProblem(request({ start: 5, end: 5 }))).toMatch(/after/);
    expect(findRequestProblem(request({ start: 5 }))).toBeUndefined();
    expect(findRequestProblem(request({ mode: FRAME_MODES.times }))).toMatch(
      /Times/,
    );
  });

  it('names codecs the way people know them', () => {
    expect(codecName('hevc')).toBe('H.265 (HEVC)');
    expect(codecName('mystery')).toBe('mystery');
    expect(codecName(null)).toBeNull();
  });

  it('never makes an empty picture', () => {
    expect(scaledSize(1920, 1080, 0.25)).toEqual({ width: 480, height: 270 });
    expect(scaledSize(1, 1, 0.25)).toEqual({ width: 1, height: 1 });
  });
});

describe('player status', () => {
  const state = {
    playing: false,
    position: 0,
    duration: 10,
    loading: false,
    blocked: false,
  };

  it('is the same for the audio and the video player', () => {
    expect(playerStatus(state)).toBe('idle');
    expect(playerStatus({ ...state, position: 4 })).toBe('paused');
    expect(playerStatus({ ...state, position: 10 })).toBe('idle');
    expect(playerStatus({ ...state, playing: true })).toBe('playing');
    expect(playerStatus({ ...state, loading: true })).toBe('loading');
    expect(playerStatus({ ...state, blocked: true, playing: true })).toBe(
      'blocked',
    );
    expect(playerStatus({ ...state, error: 'no', blocked: true })).toBe(
      'error',
    );
    expect(playerMessage({ ...state, blocked: true })).toMatch(/Click/);
  });
});
