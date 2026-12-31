import {
  endFollowingRun,
  getAIFollowState,
  isFollowingAI,
  pauseFollowingAI,
  setFollowingAI,
  showAIWork,
  startFollowingRun,
} from '../../../src/services/AIFollow';

describe('AIFollow', () => {
  afterEach(() => endFollowingRun());

  it('always shows work and cannot be paused outside a run', async () => {
    const show = jest.fn();
    expect(pauseFollowingAI()).toBe(false);
    await showAIWork('canvas', show);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('holds work back once paused and catches up on the latest of each view', async () => {
    const shown: string[] = [];
    const work = (name: string) => () => void shown.push(name);
    startFollowingRun(true);
    await showAIWork('canvas', work('first node'));
    expect(pauseFollowingAI()).toBe(true);
    expect(pauseFollowingAI()).toBe(false);
    await showAIWork('dashboard', work('page'));
    await showAIWork('canvas', work('second node'));
    await showAIWork('canvas', work('third node'));
    expect(shown).toEqual(['first node']);

    await setFollowingAI(true);
    expect(shown).toHaveLength(3);
    expect(shown).toEqual(expect.arrayContaining(['page', 'third node']));
    await showAIWork('canvas', work('fourth node'));
    expect(shown).toHaveLength(4);
  });

  it('forgets a pause when the next run starts, but respects off', () => {
    startFollowingRun(true);
    pauseFollowingAI();
    endFollowingRun();
    startFollowingRun(true);
    expect(isFollowingAI()).toBe(true);
    startFollowingRun(false);
    expect(getAIFollowState()).toEqual({ running: true, following: false });
  });
});
