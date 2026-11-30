import { expect, test } from 'vite-plus/test';
import { parseHttpDate } from '../../../src/integrations/http/http-date.ts';

test('reads an IMF-fixdate as a UTC instant', () => {
  expect(parseHttpDate('Wed, 13 Jan 2027 21:15:07 GMT')).toBe('2027-01-13T21:15:07Z');
  expect(parseHttpDate('Sun, 06 Nov 1994 08:49:37 GMT')).toBe('1994-11-06T08:49:37Z');
});

test.each([
  ['a missing header', null],
  ['an empty value', ''],
  ['the obsolete RFC 850 form', 'Sunday, 06-Nov-94 08:49:37 GMT'],
  ['the asctime form', 'Sun Nov  6 08:49:37 1994'],
  ['another zone', 'Sun, 06 Nov 1994 08:49:37 UTC'],
  ['a wrong weekday', 'Mon, 06 Nov 1994 08:49:37 GMT'],
  ['an invalid day', 'Thu, 30 Feb 2027 08:49:37 GMT'],
  ['an invalid time', 'Sun, 06 Nov 1994 24:00:00 GMT'],
  ['a leap second', 'Sun, 06 Nov 1994 23:59:60 GMT'],
  ['an ISO instant', '1994-11-06T08:49:37Z'],
  ['surrounding text', 'Sun, 06 Nov 1994 08:49:37 GMT; x'],
])('rejects %s', (_name, value) => {
  expect(parseHttpDate(value)).toBeUndefined();
});
