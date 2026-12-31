/**
 * What a node's React body shows, for useSyncExternalStore: the node updates
 * it, the body re-renders.
 */
export class ViewStore<T extends object> {
  private listeners = new Set<() => void>();

  constructor(public state: T) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): T => this.state;

  update(change: Partial<T>): void {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((listener) => listener());
  }

  dispose(): void {
    this.listeners.clear();
  }
}
