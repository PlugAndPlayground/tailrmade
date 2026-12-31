// layoutableHelpers pulls in the graph and pixi; only its pure style
// helpers are under test here
jest.mock('../../../src/pixi/utils-pixi', () => ({}));
jest.mock('../../../src/classes/GraphClass', () => ({}));
jest.mock('../../../src/InterfaceController', () => ({}));

import {
  getStaticTextPlacementProps,
  resolveStaticTextFrameStyle,
} from '../../../src/text/staticLayout';
import { staticTextWidth } from '../../../src/text/model';
import { getBasicLayoutStyles } from '../../../src/utils/layoutableHelpers';

describe('static text width', () => {
  it('keeps filling its parent when saved without a width', () => {
    expect(staticTextWidth({ content: 'old' })).toBe('100%');
    expect(
      resolveStaticTextFrameStyle({ content: 'old' }, 'column').width,
    ).toBe('100%');
  });

  it('hugs its text when its width is auto', () => {
    const style = resolveStaticTextFrameStyle(
      { content: 'new', width: 'auto' },
      'column',
    );
    expect(style.width).toBe('auto');
    // a plain width is not a converted widget's layout frame
    expect(style.display).toBeUndefined();
  });

  it('treats width as its own setting, not a placement prop', () => {
    expect(
      getStaticTextPlacementProps({ content: 'a', width: 'auto' }),
    ).toEqual({});
  });

  it('shrinks to wrap when it hugs inside a row', () => {
    const style = resolveStaticTextFrameStyle(
      { content: 'long', width: 'auto' },
      'row',
    );
    expect(style.flexShrink).toBe(1);
    expect(style.minWidth).toBeUndefined();
  });
});

describe('getBasicLayoutStyles wrapsWhenHugging', () => {
  it('lets hugging text shrink in a row, keeping its own minWidth', () => {
    const style = getBasicLayoutStyles('auto', 'auto', 'row', {
      wrapsWhenHugging: true,
    });
    expect(style.flexShrink).toBe(1);
    expect(style).not.toHaveProperty('minWidth');
  });

  it('leaves other hugging widgets at their content width', () => {
    const style = getBasicLayoutStyles('auto', 'auto', 'row');
    expect(style.flexShrink).toBe(0);
  });
});
