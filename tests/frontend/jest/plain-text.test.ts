import { toPlainName } from '../../../src/utils/plainText';

it('decodes HTML entities the AI sends in a name', () => {
  expect(toPlainName('City input &amp; geocoding')).toBe(
    'City input & geocoding',
  );
  expect(toPlainName('&lt;b&gt; &quot;x&quot; &#39;y&#x27;')).toBe(
    '<b> "x" \'y\'',
  );
  expect(toPlainName('Fetch &AMP; show')).toBe('Fetch & show');
});

it('decodes only once', () => {
  expect(toPlainName('A &amp;amp; B')).toBe('A &amp; B');
});

it('leaves plain text and unknown entities alone', () => {
  expect(toPlainName('Rock & roll')).toBe('Rock & roll');
  expect(toPlainName('Fish &chips; and &#0;')).toBe('Fish &chips; and &#0;');
});

it('trims and turns missing values into an empty name', () => {
  expect(toPlainName('  Results UI  ')).toBe('Results UI');
  expect(toPlainName(undefined)).toBe('');
  expect(toPlainName('&nbsp;')).toBe('');
});
