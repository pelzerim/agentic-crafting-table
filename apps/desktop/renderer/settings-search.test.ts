import test from 'node:test';
import assert from 'node:assert/strict';
import { matchSettings, numberRepeats } from './settings-search.ts';

const targets = [
  { page: 'Map', label: 'Map', where: 'Page', text: 'How projects look and behave on the map.' },
  { page: 'Map', label: 'Neighborhood padding', where: 'Map › Neighborhood', text: 'Space kept around project members.' },
  { page: 'Map', label: 'Snap to grid', where: 'Map › Placement', text: 'Dropped items land on the grid.' },
  { page: 'General', label: 'Keep screen awake', where: 'General › Power', text: 'Stops the display from sleeping.' },
  { page: 'General', label: 'Appearance', where: 'General › Look', text: 'Light, dark or follow the system.' },
  { page: 'agent.session:claude', label: 'Remote Control', where: 'Agents › Claude', text: 'Lets claude.ai drive a running session.' },
];
const labels = (query: string) => matchSettings(targets, query).map(target => target.label);

test('an empty query matches nothing', () => {
  assert.deepEqual(labels(''), []);
  assert.deepEqual(labels('   '), []);
});

test('every word must appear in the label, place or description, ignoring case and accents', () => {
  assert.deepEqual(labels('GRID'), ['Snap to grid']);
  assert.deepEqual(labels('screen sleep'), ['Keep screen awake']);
  assert.deepEqual(labels('claude remote'), ['Remote Control']);
  assert.deepEqual(labels('dárk'), ['Appearance']);
  assert.deepEqual(labels('grid awake'), []);
});

test('label prefixes rank first, then label words, then labels, then place and description in Settings order', () => {
  assert.deepEqual(labels('map'), ['Map', 'Neighborhood padding', 'Snap to grid']);
  assert.deepEqual(labels('padding'), ['Neighborhood padding']);
  assert.deepEqual(labels('awake'), ['Keep screen awake']);
  assert.deepEqual(labels('a'), ['Appearance', 'Keep screen awake', 'Map', 'Neighborhood padding', 'Snap to grid', 'Remote Control']);
});

test('equal names in one place are told apart, and the first keeps its plain identity', () => {
  const agent = { page: 'Secrets', label: 'Claude', where: 'Secrets › Agents' }, elsewhere = { ...agent, where: 'Secrets › Requests' };
  assert.deepEqual(numberRepeats([agent, elsewhere, agent, agent]), [agent, elsewhere, { ...agent, repeat: 1 }, { ...agent, repeat: 2 }]);
});
