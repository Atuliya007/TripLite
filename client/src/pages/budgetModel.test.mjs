import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTripBudget, shouldShowBudgetAlert } from './budgetModel.mjs';

const trip = (id, budget) => ({ id, budget });
const expense = (id, tripId, amount) => ({ id, tripId, amount });

test('spending below budget and at exactly 100 percent does not exceed the budget', () => {
  const tripRecord = trip('trip-a', 10000);
  assert.equal(calculateTripBudget(tripRecord, [expense('1', 'trip-a', 9500)]).exceeded, false);
  const exactlyAtBudget = calculateTripBudget(tripRecord, [expense('1', 'trip-a', 6000), expense('2', 'trip-a', 4000)]);
  assert.equal(exactlyAtBudget.exceeded, false);
  assert.equal(shouldShowBudgetAlert({ ...exactlyAtBudget, alreadyAlerted: false }), false);
  assert.equal(calculateTripBudget(trip('decimal', 0.3), [expense('a', 'decimal', 0.1), expense('b', 'decimal', 0.2)]).exceeded, false);
});

test('spending above budget calculates the overage and triggers once until reset', () => {
  const status = calculateTripBudget(trip('trip-a', 10000), [expense('1', 'trip-a', 10500)]);
  assert.equal(status.exceeded, true);
  assert.equal(status.amountExceeded, 500);
  assert.equal(shouldShowBudgetAlert({ ...status, alreadyAlerted: false }), true);
  assert.equal(shouldShowBudgetAlert({ ...status, alreadyAlerted: true }), false);
});

test('zero or missing budget never triggers an alert', () => {
  assert.equal(calculateTripBudget(trip('zero', 0), [expense('1', 'zero', 100)]).exceeded, false);
  assert.equal(calculateTripBudget(trip('missing', undefined), [expense('2', 'missing', 100)]).exceeded, false);
  assert.equal(calculateTripBudget(null, [expense('3', 'missing', 100)]).exceeded, false);
});

test('expense add, edit, and delete recalculate the selected trip threshold', () => {
  const selected = trip('trip-a', 10000);
  const initial = [expense('1', 'trip-a', 6000), expense('2', 'trip-a', 3500)];
  assert.equal(calculateTripBudget(selected, initial).exceeded, false);
  const added = [...initial, expense('3', 'trip-a', 800)];
  assert.equal(calculateTripBudget(selected, added).amountExceeded, 300);
  const edited = added.map(item => item.id === '3' ? { ...item, amount: 200 } : item);
  assert.equal(calculateTripBudget(selected, edited).exceeded, false);
  assert.equal(calculateTripBudget(selected, added.filter(item => item.id !== '2')).exceeded, false);
  const crossedAgain = edited.map(item => item.id === '3' ? { ...item, amount: 1000 } : item);
  assert.equal(shouldShowBudgetAlert({ ...calculateTripBudget(selected, crossedAgain), alreadyAlerted: false }), true);
});

test('expense totals stay isolated by trip when the selected trip changes', () => {
  const trips = [trip('trip-a', 10000), trip('trip-b', 2000)];
  const expenses = [expense('1', 'trip-a', 9500), expense('2', 'trip-b', 2500)];
  assert.equal(calculateTripBudget(trips[0], expenses).exceeded, false);
  assert.equal(calculateTripBudget(trips[1], expenses).amountExceeded, 500);
});
