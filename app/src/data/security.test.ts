import { browserName, cleanCode, qrImage } from './security';

it('reads a code however it is typed', () => {
  expect(cleanCode('123 456')).toBe('123456');
  expect(cleanCode('12-34-56-78')).toBe('123456');
});
it('keeps the # signs of the QR picture', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="#000"/></svg>';
  for (const src of [svg, 'data:image/svg+xml;utf-8,' + svg]) {
    expect(qrImage(src)).not.toContain('#');
    expect(decodeURIComponent(qrImage(src).split(',')[1]!)).toBe(svg);
  }
  expect(qrImage('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
});
it('names browsers in plain words', () => {
  expect(browserName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0')).toBe('Edge on Windows');
  expect(browserName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe('Safari on iPhone or iPad');
  expect(browserName('')).toBe('');
});
