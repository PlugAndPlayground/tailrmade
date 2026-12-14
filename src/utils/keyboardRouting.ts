type InputOwner = 'app' | 'editor' | 'control';

// An event keeps its owner even if an earlier listener changes view or focus.
const eventOwners = new WeakMap<Event, InputOwner>();
const textInputSelector =
  'textarea, input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]), ' +
  '[id$="Input"], .editor-input, .native-edit-context, .MuiInputBase-input, .MuiInput-input, .contenteditable, [data-dashboard-editable]';
const overlaySelector =
  'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

function eventElement(event: Event): HTMLElement | null {
  const target = event.composedPath?.()[0] ?? event.target;
  return typeof Element !== 'undefined' && target instanceof Element
    ? (target as HTMLElement)
    : null;
}

export function isEventComingFromWithinTextInput(event: Event): boolean {
  const element = eventElement(event);
  return Boolean(
    element?.isContentEditable || element?.closest(textInputSelector),
  );
}

export function isEditorTextInput(event: Event, appView: boolean): boolean {
  const element = eventElement(event);
  return (
    !appView &&
    isEventComingFromWithinTextInput(event) &&
    !element?.closest(overlaySelector) &&
    element
      ?.closest('[data-keyboard-scope]')
      ?.getAttribute('data-keyboard-scope') !== 'app'
  );
}

export function getInputOwner(event: Event, appView: boolean): InputOwner {
  const cached = eventOwners.get(event);
  if (cached) return cached;

  const element = eventElement(event);
  const keyEvent = event as KeyboardEvent;
  let owner: InputOwner;
  if (
    isEventComingFromWithinTextInput(event) ||
    element?.closest(`${overlaySelector}, input, select`) ||
    keyEvent.isComposing ||
    keyEvent.key === 'Tab' ||
    ((keyEvent.key === 'Enter' || keyEvent.key === ' ') &&
      element?.closest('button, a[href], summary, [role="button"]'))
  ) {
    owner = 'control';
  } else {
    const scope = element?.closest('[data-keyboard-scope]');
    owner = appView
      ? 'app'
      : ((scope?.getAttribute('data-keyboard-scope') as InputOwner) ??
        'editor');
  }
  eventOwners.set(event, owner);
  return owner;
}

export function shouldHandleInput(
  event: Event,
  owner: InputOwner,
  appView: boolean,
): boolean {
  return !event.defaultPrevented && getInputOwner(event, appView) === owner;
}

export function focusGraphCanvas(): void {
  document
    .querySelector<HTMLElement>('canvas[data-keyboard-scope="editor"]')
    ?.focus({ preventScroll: true });
}
