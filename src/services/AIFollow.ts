// Whether the view follows the AI while it works. On by default; it pauses for
// the rest of the run once the user moves around themselves. Free of app
// imports, so the canvas and the interface can both use it.

interface AIFollowState {
  running: boolean;
  following: boolean;
}

// the AI moves two things, and picking up again has to catch up on both
type AIView = 'canvas' | 'dashboard';
type ShowWork = () => void | Promise<void>;

const IDLE: AIFollowState = { running: false, following: true };

let state = IDLE;
const latestWork = new Map<AIView, ShowWork>();
const listeners = new Set<() => void>();

const setState = (next: AIFollowState): void => {
  state = next;
  listeners.forEach((listener) => listener());
};

/** Stable between changes, as useSyncExternalStore requires. */
export const getAIFollowState = (): AIFollowState => state;

export const subscribeToAIFollow = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const isFollowingAI = (): boolean => state.following;

export const startFollowingRun = (following: boolean): void => {
  latestWork.clear();
  setState({ running: true, following });
};

export const endFollowingRun = (): void => {
  latestWork.clear();
  setState(IDLE);
};

/** Shows what the AI just did, or keeps it for when the user follows again. */
export const showAIWork = async (
  view: AIView,
  show: ShowWork,
): Promise<void> => {
  if (state.running) latestWork.set(view, show);
  if (state.following) await show();
};

/** The user moved the view or a node. Returns whether that stopped following. */
export const pauseFollowingAI = (): boolean => {
  if (!state.running || !state.following) return false;
  setState({ ...state, following: false });
  return true;
};

/** The toggle: following again catches up with the latest work. */
export const setFollowingAI = async (following: boolean): Promise<void> => {
  if (!state.running) return;
  setState({ ...state, following });
  if (!following) return;
  for (const show of [...latestWork.values()]) await show();
};
