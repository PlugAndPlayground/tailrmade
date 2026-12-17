import { UNSET_VALUE } from '../../utils/constants';

// A surface rendered by SurfaceRenderer is never the top-level page (canvas
// preview, embedded surface, modal preview - see UISurfaceWidget), yet its
// stored ROOT carries page-level sizing: minHeight '50dvh' / height '100dvh'
// are relative to the WINDOW even when embedded, and maxWidth 'lg' centers
// against a page that isn't there. Translate those to wrapper-relative
// sizing - the placement of an embedded surface belongs to its parent, the
// same philosophy that suppresses the embedded root's Layout socket
// (uiSurface.tsx). The page margins (pageMargins.ts) are off for the same
// reason: they keep a page off the screen edge, which an embedded one is not
// next to. Inner layout is untouched.
const isWindowRelativeSize = (value: unknown): boolean =>
  typeof value === 'string' && /^\d+(\.\d+)?[dsl]?v(h|w)$/.test(value);

export const neutralizeEmbeddedRootProps = (
  props: Record<string, unknown>,
): Record<string, unknown> => {
  const result: Record<string, unknown> = {
    ...props,
    maxWidth: false,
    pageMargins: false,
  };
  if (isWindowRelativeSize(result.height)) {
    result.height = '100%';
  }
  for (const key of ['minHeight', 'minWidth', 'maxHeight'] as const) {
    if (isWindowRelativeSize(result[key])) {
      result[key] = UNSET_VALUE;
    }
  }
  return result;
};
