import type PPNode from '../../classes/NodeClass';
import { pushOutputs } from './livePush';

/**
 * A Details output that follows a node's view outside of its executions.
 * Loading a file passes through a few states at once, so only the one it
 * settles on goes out, and only if it says something new.
 */
export class DetailsOutput {
  private timer?: number;
  private published: string;

  constructor(
    private readonly node: PPNode,
    private readonly socketName: string,
    private readonly describe: () => object,
  ) {
    this.published = JSON.stringify(describe());
  }

  publish(): void {
    if (this.timer !== undefined || this.node.destroyed) return;
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      if (this.node.destroyed) return;
      const details = this.describe();
      const state = JSON.stringify(details);
      if (state === this.published) return;
      this.published = state;
      this.node.setOutputData(this.socketName, details);
      pushOutputs(this.node, [this.socketName]);
    });
  }

  dispose(): void {
    window.clearTimeout(this.timer);
  }
}
