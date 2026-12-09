import {
  progressPercent,
  progressText,
} from '../../../src/nodes/widgets/progressPercent';

describe('progressPercent', () => {
  it('is the share of the maximum, as a percentage', () => {
    expect(progressPercent(64, 100)).toBe(64);
    expect(progressPercent(38, 50)).toBe(76);
  });

  it('shows an empty or a full bar outside the range', () => {
    expect(progressPercent(-5, 100)).toBe(0);
    expect(progressPercent(150, 100)).toBe(100);
  });

  it('shows an empty bar for anything that is not a number', () => {
    expect(progressPercent(undefined, 100)).toBe(0);
    expect(progressPercent('much', 100)).toBe(0);
    expect(progressPercent(5, 0)).toBe(0);
  });
});

describe('progressText', () => {
  it('fills in the value and the maximum', () => {
    expect(progressText('{{value}}%', 64, 100)).toBe('64%');
    expect(progressText('{{value}} / {{max}} GB', 38, 50)).toBe('38 / 50 GB');
  });

  it('rounds long fractions', () => {
    expect(progressText('{{value}}', 1 / 3, 1)).toBe('0.33');
  });

  it('is empty when there is no text to show', () => {
    expect(progressText('', 64, 100)).toBe('');
    expect(progressText(undefined, 64, 100)).toBe('');
  });
});
