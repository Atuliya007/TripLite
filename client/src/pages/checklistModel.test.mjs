import test from 'node:test';
import assert from 'node:assert/strict';
import { isFinalItemCompletion } from './checklistModel.mjs';

const items = values => values.map(([id, packed]) => ({ id, packed }));

test('only checking the last unchecked item completes a non-empty checklist', () => {
  const checklist = items([['passport', true], ['charger', false]]);
  assert.equal(isFinalItemCompletion(checklist, 'charger', true), true);
  assert.equal(isFinalItemCompletion(checklist, 'passport', true), false);
  assert.equal(isFinalItemCompletion(checklist, 'charger', false), false);
});

test('partial and empty checklists do not trigger a celebration', () => {
  assert.equal(isFinalItemCompletion(items([['a', false], ['b', false]]), 'a', true), false);
  assert.equal(isFinalItemCompletion([], 'anything', true), false);
});

test('unchecking then completing again starts another valid completion cycle', () => {
  const complete = items([['a', true], ['b', true]]);
  assert.equal(isFinalItemCompletion(complete, 'b', false), false);
  const reopened = items([['a', true], ['b', false]]);
  assert.equal(isFinalItemCompletion(reopened, 'b', true), true);
});

test('completion is evaluated only against the selected trip list', () => {
  const firstTrip = items([['a1', true], ['a2', true]]);
  const selectedTrip = items([['b1', true], ['b2', false]]);
  assert.equal(firstTrip.every(item => item.packed), true);
  assert.equal(isFinalItemCompletion(selectedTrip, 'b2', true), true);
  assert.equal(isFinalItemCompletion(selectedTrip, 'b1', true), false);
});
