import type PPNode from '../../classes/NodeClass';

export interface LivePushNode {
  id: string;
  destroyed: boolean;
  getOutputSocketByName(name: string):
    | {
        hasLink(): boolean;
        getDirectDependents(): LivePushTarget[];
      }
    | undefined;
}

export interface LivePushTarget {
  id: string;
  updateBehaviour: { update: boolean };
}

type RunChain = (nodes: PPNode[], excludedParent: string) => Promise<void>;

const defaultRunChain: RunChain = async (nodes, excludedParent) => {
  // loaded lazily so this module stays testable without the graph
  const { default: FlowLogic } = await import('../../classes/FlowLogic');
  await FlowLogic.executeOptimizedChainBatch(nodes, excludedParent);
};

/**
 * Runs the nodes downstream of a live source each time it has something new:
 * a camera frame, a microphone level. Only the nodes wired to the given
 * output sockets run, not those on the source's other outputs, and the source
 * itself doesn't run again: its outputs hold the same objects, only their
 * contents change.
 *
 * A push that arrives while the last one is still running is dropped, not
 * queued, so a slow chain gets fewer updates instead of a growing backlog.
 */
export class LivePush {
  private inFlight = false;
  /** Pushes dropped because the previous one was still running. */
  skipped = 0;
  /** Pushes that ran. */
  pushed = 0;

  constructor(
    private readonly node: LivePushNode,
    private readonly socketNames: string[],
    private readonly runChain: RunChain = defaultRunChain,
  ) {}

  hasListeners(): boolean {
    return this.socketNames.some((name) =>
      this.node.getOutputSocketByName(name)?.hasLink(),
    );
  }

  get busy(): boolean {
    return this.inFlight;
  }

  getTargets(): LivePushTarget[] {
    const targets = new Map<string, LivePushTarget>();
    this.socketNames.forEach((name) => {
      this.node
        .getOutputSocketByName(name)
        ?.getDirectDependents()
        .forEach((target) => {
          if (target.updateBehaviour.update) targets.set(target.id, target);
        });
    });
    return Array.from(targets.values());
  }

  /** Returns false if the push was dropped or there was nobody to tell. */
  push(): boolean {
    if (this.node.destroyed) return false;
    if (this.inFlight) {
      this.skipped += 1;
      return false;
    }
    const targets = this.getTargets();
    if (!targets.length) return false;
    this.inFlight = true;
    this.pushed += 1;
    void this.runChain(targets as unknown as PPNode[], this.node.id)
      .catch((error) => console.warn('Live update failed', error))
      .finally(() => {
        this.inFlight = false;
      });
    return true;
  }
}

/**
 * Runs the nodes wired to the given outputs once, for a change that happens
 * now and then (a recording was saved, playback ended). Unlike a live push it
 * is never dropped: the nodes downstream would be left with the old state.
 */
export const pushOutputs = (node: LivePushNode, socketNames: string[]): void =>
  void new LivePush(node, socketNames).push();
