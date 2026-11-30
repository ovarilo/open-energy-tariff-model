import { expect, test } from 'vite-plus/test';

test('the runtime provides Temporal with the IANA time zone database', () => {
  const beforeSpringForward = Temporal.ZonedDateTime.from('2025-03-30T01:30[Europe/Paris]');
  expect(beforeSpringForward.add({ hours: 1 }).toString()).toBe(
    '2025-03-30T03:30:00+02:00[Europe/Paris]',
  );
});
