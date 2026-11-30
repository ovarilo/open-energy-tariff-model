import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vite-plus/test';
import {
  calendarUpdatedEvent,
  canonicalJson,
  contentHash,
  dayRevision,
  eventId,
  projectionUpdatedEvent,
  tariffVersionPublishedEvent,
} from '../../src/index.ts';
import type { CalendarDayObservation, ObservationSource } from '../../src/index.ts';

const mirror: ObservationSource = {
  id: 'mirror-test',
  authority: 'MIRROR',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};
const authority: ObservationSource = {
  id: 'authority-test',
  authority: 'AUTHORITATIVE',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};

const confirmed = (value: string, extra: Partial<CalendarDayObservation> = {}) =>
  ({
    calendar: 'FR_TEMPO',
    tariffDay: '2026-12-01',
    status: 'CONFIRMED',
    value,
    source: mirror,
    publishedAt: '2026-11-30T10:40:00+01:00',
    retrievedAt: '2026-11-30T11:00:00+01:00',
    ...extra,
  }) satisfies CalendarDayObservation;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

describe('canonicalJson', () => {
  test('sorts object keys at every depth and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 0 }], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[2,{"y":0,"z":1}]},"b":1}',
    );
  });

  test('drops undefined properties like JSON.stringify', () => {
    expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}');
  });

  test('contentHash is the sha256 of the canonical JSON, whatever the key order', () => {
    expect(contentHash({ b: 1, a: 2 })).toBe(sha256('{"a":2,"b":1}'));
    expect(contentHash({ a: 2, b: 1 })).toBe(contentHash({ b: 1, a: 2 }));
  });
});

describe('dayRevision', () => {
  test('hashes the source id, status and value', () => {
    expect(dayRevision(confirmed('RED'))).toBe(
      contentHash({ sourceId: 'mirror-test', status: 'CONFIRMED', value: 'RED' }),
    );
  });

  test('ignores publishedAt, retrievedAt and sourceRevision', () => {
    const later = confirmed('RED', {
      publishedAt: '2026-12-01T10:40:00+01:00',
      retrievedAt: '2026-12-01T11:00:00+01:00',
      sourceRevision: 'etag-2',
    });
    expect(dayRevision(later)).toBe(dayRevision(confirmed('RED')));
  });

  test('changes with the value, the status or the source', () => {
    const base = dayRevision(confirmed('RED'));
    expect(dayRevision(confirmed('WHITE'))).not.toBe(base);
    expect(dayRevision(confirmed('RED', { status: 'PROVISIONAL' }))).not.toBe(base);
    expect(dayRevision(confirmed('RED', { source: authority }))).not.toBe(base);
  });
});

describe('eventId', () => {
  test('is evt_ plus the hash of type, subject and both revisions', () => {
    expect(eventId('calendar.updated', 'FR_TEMPO/2026-12-01', 'a', 'b')).toBe(
      `evt_${contentHash({
        type: 'calendar.updated',
        subject: 'FR_TEMPO/2026-12-01',
        previousRevision: 'a',
        currentRevision: 'b',
      })}`,
    );
  });

  test('distinguishes a first revision from a later one', () => {
    expect(eventId('calendar.updated', 's', undefined, 'b')).not.toBe(
      eventId('calendar.updated', 's', 'a', 'b'),
    );
  });

  test('chains to the previous event of the subject, which a repeat transition changes', () => {
    expect(eventId('calendar.updated', 's', 'a', 'b', 'evt_1')).toBe(
      `evt_${contentHash({
        type: 'calendar.updated',
        subject: 's',
        previousRevision: 'a',
        currentRevision: 'b',
        previousEventId: 'evt_1',
      })}`,
    );
    expect(eventId('calendar.updated', 's', 'a', 'b', 'evt_1')).not.toBe(
      eventId('calendar.updated', 's', 'a', 'b', 'evt_3'),
    );
  });
});

describe('calendarUpdatedEvent', () => {
  test('carries both revisions, the source and the data-derived occurredAt', () => {
    const previous = confirmed('WHITE', { publishedAt: '2026-11-30T10:40:00+01:00' });
    const current = confirmed('RED', {
      source: authority,
      publishedAt: '2026-11-30T16:00:00+01:00',
      retrievedAt: '2026-11-30T17:00:00+01:00',
    });
    const event = calendarUpdatedEvent({ change: 'CORRECTED', previous, current });
    expect(event).toEqual({
      id: eventId(
        'calendar.updated',
        'FR_TEMPO/2026-12-01',
        dayRevision(previous),
        dayRevision(current),
      ),
      type: 'calendar.updated',
      subject: 'FR_TEMPO/2026-12-01',
      calendar: 'FR_TEMPO',
      tariffDay: '2026-12-01',
      change: 'CORRECTED',
      previous: {
        revision: dayRevision(previous),
        sourceId: 'mirror-test',
        authority: 'MIRROR',
        status: 'CONFIRMED',
        value: 'WHITE',
        publishedAt: '2026-11-30T10:40:00+01:00',
      },
      current: {
        revision: dayRevision(current),
        sourceId: 'authority-test',
        authority: 'AUTHORITATIVE',
        status: 'CONFIRMED',
        value: 'RED',
        publishedAt: '2026-11-30T16:00:00+01:00',
      },
      source: authority,
      occurredAt: '2026-11-30T16:00:00+01:00',
    });
  });

  test('falls back to retrievedAt when the current observation has no publishedAt', () => {
    const current: CalendarDayObservation = {
      calendar: 'FR_TEMPO',
      tariffDay: '2026-12-01',
      status: 'UNKNOWN',
      source: mirror,
      retrievedAt: '2026-11-30T17:00:00+01:00',
    };
    const event = calendarUpdatedEvent({
      change: 'WITHDRAWN',
      previous: confirmed('RED'),
      current,
      conflict: 'SOURCE_CONFLICT',
    });
    expect(event.occurredAt).toBe('2026-11-30T17:00:00+01:00');
    expect(event.current).toEqual({
      revision: dayRevision(current),
      sourceId: 'mirror-test',
      authority: 'MIRROR',
      status: 'UNKNOWN',
      conflict: 'SOURCE_CONFLICT',
    });
  });

  test('has no previous revision for a first observation', () => {
    const event = calendarUpdatedEvent({ change: 'PUBLISHED', current: confirmed('BLUE') });
    expect(event).not.toHaveProperty('previous');
    expect(event.id).toBe(
      eventId('calendar.updated', 'FR_TEMPO/2026-12-01', undefined, dayRevision(confirmed('BLUE'))),
    );
  });

  test('keeps its id when only publishedAt or retrievedAt move', () => {
    const first = calendarUpdatedEvent({ change: 'PUBLISHED', current: confirmed('BLUE') });
    const again = calendarUpdatedEvent({
      change: 'PUBLISHED',
      current: confirmed('BLUE', {
        publishedAt: '2026-12-01T10:40:00+01:00',
        retrievedAt: '2026-12-01T11:00:00+01:00',
      }),
    });
    expect(again.id).toBe(first.id);
  });
});

describe('projection events', () => {
  const source = { id: 'energy-tariff-ocpi/refresh' };

  test('projection.updated is keyed by the projection and both content hashes', () => {
    const event = projectionUpdatedEvent({
      projectionId: 'tempo-blue',
      previous: { tariffId: 'tempo-aaa', contentHash: 'aaa' },
      current: { tariffId: 'tempo-bbb', contentHash: 'bbb' },
      source,
      occurredAt: '2026-11-30T10:40:00+01:00',
    });
    expect(event).toEqual({
      id: eventId('projection.updated', 'tempo-blue', 'aaa', 'bbb'),
      type: 'projection.updated',
      subject: 'tempo-blue',
      previous: { revision: 'aaa', tariffId: 'tempo-aaa' },
      current: { revision: 'bbb', tariffId: 'tempo-bbb' },
      source,
      occurredAt: '2026-11-30T10:40:00+01:00',
    });
  });

  test('tariff.version.published is keyed by the projection and both definition versions', () => {
    const event = tariffVersionPublishedEvent({
      projectionId: 'tempo-blue',
      current: { definitionVersion: '2026-08', tariffId: 'tempo-bbb' },
      source,
      occurredAt: '2026-11-30T10:40:00+01:00',
    });
    expect(event).toEqual({
      id: eventId('tariff.version.published', 'tempo-blue', undefined, '2026-08'),
      type: 'tariff.version.published',
      subject: 'tempo-blue',
      current: { revision: '2026-08', tariffId: 'tempo-bbb' },
      source,
      occurredAt: '2026-11-30T10:40:00+01:00',
    });
  });
});
