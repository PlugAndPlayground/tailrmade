import InterfaceController, { ListenEvent } from '../../InterfaceController';
import PPStorage from '../../PPStorage';

/**
 * A node's wait for a file that isn't in this browser's storage yet: one that
 * was dropped a moment ago, or a recording still being saved.
 */
export class StoredResourceWait {
  private listenerId?: string;

  load(resourceId: string): Promise<Blob | undefined> {
    return PPStorage.getInstance().loadResource(resourceId, true);
  }

  waitFor(resourceId: string, onStored: () => void): void {
    this.cancel();
    this.listenerId = InterfaceController.addListener(
      ListenEvent.ResourceUpdated,
      (data: { id: string; deleted?: boolean }) => {
        if (data.id !== resourceId || data.deleted) return;
        this.cancel();
        onStored();
      },
    );
  }

  cancel(): void {
    if (this.listenerId === undefined) return;
    InterfaceController.removeListener(this.listenerId);
    this.listenerId = undefined;
  }
}
