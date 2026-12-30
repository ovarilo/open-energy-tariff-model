import {
  publicHolidayCalendarFaults,
  type PublicHolidayCalendar,
} from '../../../domain/public-holiday-calendar.ts';
import type { DocumentRule } from './finding.ts';
import { violation } from './helpers.ts';

/** ETP-SEM-031: the coverage holds dates, and the holidays lie in it in date order, each once. */
export const publicHolidayCoverageRule: DocumentRule<PublicHolidayCalendar> = (calendar) =>
  publicHolidayCalendarFaults(calendar).map(({ at, detail }) =>
    violation('ETP-SEM-031', at, detail),
  );
