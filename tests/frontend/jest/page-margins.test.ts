import { neutralizeEmbeddedRootProps } from '../../../src/components/dashboard/embeddedRoot';
import { resolveCustomStylesForPreviewWidth } from '../../../src/components/dashboard/viewState';
import {
  PAGE_MARGIN_RULES,
  withPageMargins,
} from '../../../src/utils/pageMargins';
import { rootProps, savedRootProps } from '../../../src/utils/surfaceTree';

const TABLET = '@media (min-width: 601px) and (max-width: 900px)';
const PHONE = '@media (max-width: 600px)';

describe('page margins', () => {
  it('are a setting of new pages, not CSS they store', () => {
    expect(rootProps.pageMargins).toBe(true);
    expect(rootProps.customStyles).toEqual({});
  });

  it('keep tablet and phone pages off the screen edge', () => {
    const styles = withPageMargins({}, [0, 0, 0, 0]);
    expect(resolveCustomStylesForPreviewWidth(styles, 820)).toEqual({
      paddingLeft: '16px',
      paddingRight: '16px',
    });
    expect(resolveCustomStylesForPreviewWidth(styles, 390)).toEqual({
      paddingLeft: '8px',
      paddingRight: '8px',
    });
    expect(resolveCustomStylesForPreviewWidth(styles, 1400)).toEqual({});
  });

  it("add to the page's own side padding", () => {
    const styles = withPageMargins({}, [4, 10, 4, 20]);
    expect(styles[TABLET]).toEqual({
      paddingLeft: '36px',
      paddingRight: '26px',
    });
  });

  it('give way to the rules a page saved before the setting', () => {
    const saved = {
      [TABLET]: { padding: '0px 16px' },
      [PHONE]: { padding: '0px 8px' },
      color: 'red',
    };
    expect(withPageMargins(saved, [0, 0, 0, 0])).toEqual(saved);
  });

  it('cover exactly the media queries pages used to store', () => {
    expect(PAGE_MARGIN_RULES.map((rule) => rule.query)).toEqual([
      TABLET,
      PHONE,
    ]);
  });

  it('are off for a page drawn inside another one', () => {
    const embedded = neutralizeEmbeddedRootProps({ ...rootProps });
    expect(embedded.pageMargins).toBe(false);
  });

  it('stay off for a page saved before the setting', () => {
    // a saved ROOT is filled in from these on load (surfaceSync.ts)
    expect(savedRootProps).not.toHaveProperty('pageMargins');
    expect(Object.keys(savedRootProps).length).toBe(
      Object.keys(rootProps).length - 1,
    );
  });
});
