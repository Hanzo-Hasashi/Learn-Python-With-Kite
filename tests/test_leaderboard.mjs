import test from 'node:test';
import assert from 'node:assert/strict';
import { rankLeaderboard } from '../web/lib/leaderboard.mjs';

const users = [
  { id: 1, name: 'Inactive Learner', created_at: '2026-01-01T00:00:00.000Z' },
  { id: 2, name: 'Active Learner', created_at: '2026-02-01T00:00:00.000Z' },
  { id: 3, name: 'Another Active', created_at: '2026-03-01T00:00:00.000Z' },
];

test('period leaderboards show only users who earned XP during that period', () => {
  const board = rankLeaderboard(
    users,
    new Map([[1, 0], [2, 25], [3, 10]]),
    'week',
    1,
  );

  assert.deepEqual(board.leaders, [
    { rank: 1, name: 'Active', xp: 25 },
    { rank: 2, name: 'Another', xp: 10 },
  ]);
  assert.deepEqual(board.current, { rank: null, xp: 0 });
});

test('all-time leaderboard retains accounts with zero XP', () => {
  const board = rankLeaderboard(
    users,
    new Map([[1, 0], [2, 25], [3, 10]]),
    'all',
    1,
  );

  assert.equal(board.leaders.length, 3);
  assert.deepEqual(board.leaders.at(-1), { rank: 3, name: 'Inactive', xp: 0 });
  assert.deepEqual(board.current, { rank: 3, xp: 0 });
});

test('empty activity yields an empty period board and an unranked current user', () => {
  const board = rankLeaderboard(users, new Map(), 'week', 2);

  assert.deepEqual(board.leaders, []);
  assert.deepEqual(board.current, { rank: null, xp: 0 });
});
