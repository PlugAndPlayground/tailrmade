// The side margins a page gets on tablets and phones, so its content does not
// touch the screen edge. They belong to being the page the screen shows, not
// to the page's own styles: a page drawn inside another one (a template row,
// an embedded page, a modal) gets none - see neutralizeEmbeddedRootProps.
//
// Pages saved before this setting existed store the same two media queries in
// their customStyles. Those keys win over these (see withPageMargins), so such
// pages look exactly as they did.
export const PAGE_MARGIN_RULES = [
  { query: '@media (min-width: 601px) and (max-width: 900px)', margin: 16 },
  { query: '@media (max-width: 600px)', margin: 8 },
] as const;

/**
 * The root's customStyles with the page margins added in front, on top of
 * the root's own left/right padding ([top, right, bottom, left]).
 */
export const withPageMargins = (
  customStyles: Record<string, any>,
  padding: number[],
): Record<string, any> => {
  const marginStyles: Record<string, any> = {};
  for (const { query, margin } of PAGE_MARGIN_RULES) {
    marginStyles[query] = {
      paddingRight: `${(padding[1] ?? 0) + margin}px`,
      paddingLeft: `${(padding[3] ?? 0) + margin}px`,
    };
  }
  return { ...marginStyles, ...customStyles };
};
