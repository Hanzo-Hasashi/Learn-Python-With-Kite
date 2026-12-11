export function rankLeaderboard(users, scores, period, currentUserId) {
  const ranked = users
    .filter((user) => period === 'all' || Number(scores.get(user.id) || 0) > 0)
    .sort((a, b) => (Number(scores.get(b.id) || 0) - Number(scores.get(a.id) || 0))
      || new Date(a.created_at) - new Date(b.created_at) || Number(a.id) - Number(b.id));
  const currentIndex = currentUserId == null
    ? -1
    : ranked.findIndex((user) => user.id === currentUserId);

  return {
    leaders: ranked.slice(0, 10).map((user, index) => ({
      rank: index + 1,
      name: String(user.name || '').split(/\s+/)[0],
      xp: Number(scores.get(user.id) || 0),
    })),
    current: currentUserId == null
      ? null
      : {
          rank: currentIndex < 0 ? null : currentIndex + 1,
          xp: Number(scores.get(currentUserId) || 0),
        },
  };
}
