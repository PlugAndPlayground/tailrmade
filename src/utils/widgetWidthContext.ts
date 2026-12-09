import React from 'react';

/**
 * The width a widget is given on a page, as its layout settings set it:
 * 'auto' when it hugs its content, otherwise a length or a percentage.
 * Undefined outside a page (the canvas).
 */
export const WidgetWidthContext = React.createContext<string | undefined>(
  undefined,
);

/** True when the widget sizes to its content (Hug) instead of a set width. */
export const useWidgetHugsWidth = (): boolean =>
  React.useContext(WidgetWidthContext) === 'auto';
