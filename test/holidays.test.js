import { test } from 'node:test';
import assert from 'node:assert/strict';
import { easterSunday, berlinHolidays } from '../src/domain/holidays.js';
import { countWorkdays, weekdayIndex, daysInMonth, nextMonthKey, prevMonthKey } from '../src/domain/calendar.js';

test('Ostersonntag 2024–2027', () => {
  assert.equal(easterSunday(2024), '2024-03-31');
  assert.equal(easterSunday(2025), '2025-04-20');
  assert.equal(easterSunday(2026), '2026-04-05');
  assert.equal(easterSunday(2027), '2027-03-28');
});

test('Berliner Feiertage 2026 vollständig', () => {
  const dates = berlinHolidays(2026).map((h) => h.date);
  assert.deepEqual(dates, [
    '2026-01-01', '2026-03-08', '2026-04-03', '2026-04-06', '2026-05-01',
    '2026-05-14', '2026-05-25', '2026-10-03', '2026-12-25', '2026-12-26',
  ]);
  const names = Object.fromEntries(berlinHolidays(2026).map((h) => [h.date, h.name]));
  assert.equal(names['2026-04-03'], 'Karfreitag');
  assert.equal(names['2026-05-14'], 'Christi Himmelfahrt');
  assert.equal(names['2026-05-25'], 'Pfingstmontag');
});

test('Kalender: Wochentage, Monatslängen, Monatswechsel', () => {
  assert.equal(weekdayIndex('2026-09-01'), 1); // Dienstag
  assert.equal(weekdayIndex('2026-01-01'), 3); // Donnerstag
  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(nextMonthKey('2026-12'), '2027-01');
  assert.equal(prevMonthKey('2027-01'), '2026-12');
});

test('Arbeitstage 2026', () => {
  const holidays = new Map(berlinHolidays(2026).map((h) => [h.date, h.name]));
  assert.equal(countWorkdays(2026, 1, holidays), 21);
  assert.equal(countWorkdays(2026, 9, holidays), 22);
});
