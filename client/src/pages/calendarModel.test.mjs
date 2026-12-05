import test from 'node:test';
import assert from 'node:assert/strict';
import { assignTripColors, getMonthGrid, indexTripsByDate, toDateKey } from './calendarModel.mjs';

const trip = (id, name, startDate, endDate) => ({ id, name, startDate, endDate });

test('trip date indexing includes both endpoints and every date across month boundaries', () => {
  const index = indexTripsByDate([trip('one', 'One', '2027-01-30', '2027-02-02')]);
  assert.deepEqual([...index.keys()], ['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02']);
  assert.equal(index.get('2027-01-30')[0].name, 'One');
  assert.equal(index.has('2027-02-03'), false);
});

test('overlapping trips remain separately available for the shared date', () => {
  const first = trip('one', 'Coast break', '2027-04-03', '2027-04-07');
  const second = trip('two', 'Mountain week', '2027-04-05', '2027-04-09');
  const index = indexTripsByDate([first, second]);
  assert.deepEqual(index.get('2027-04-05').map(item => item.name), ['Coast break', 'Mountain week']);
  const colors = assignTripColors([first, second]);
  assert.notEqual(colors.one, colors.two);
});

test('trip colors and calendar weekday alignment are stable', () => {
  const trips = [trip('stable-b', 'B', '2027-04-01', '2027-04-01'), trip('stable-a', 'A', '2027-04-01', '2027-04-01')];
  assert.deepEqual(assignTripColors(trips), assignTripColors([...trips].reverse()));
  const days = getMonthGrid(new Date(2027, 3, 1));
  assert.equal(days.length, 42);
  assert.equal(days[0].getDay(), 0);
  assert.equal(toDateKey(days[0]), '2027-03-28');
  assert.equal(toDateKey(days[3]), '2027-03-31');
  assert.equal(toDateKey(days[4]), '2027-04-01');
});
