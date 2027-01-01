/**
 * Browsers hold sound back until the page has been clicked once. This waits
 * for that click, anywhere on the page, and tries again.
 */
export class TapToPlay {
  private onTap?: () => void;

  wait(retry: () => void): void {
    this.cancel();
    this.onTap = () => {
      this.cancel();
      retry();
    };
    document.addEventListener('click', this.onTap, true);
  }

  cancel(): void {
    if (!this.onTap) return;
    document.removeEventListener('click', this.onTap, true);
    this.onTap = undefined;
  }
}
