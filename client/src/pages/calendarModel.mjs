export const tripPalette = [
  '#386b57', '#b36b45', '#5575a4', '#8b659e', '#b18b32', '#37858a',
  '#a84e63', '#678044', '#80644c', '#536f78', '#9a7043', '#625e9a',
  '#368063', '#ad5c38', '#4d69a0', '#92714f',
];

export const toDateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const fromDateKey = key => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
};

export const formatDateKey = key => fromDateKey(key).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

function hashId(id) {
  let hash = 2166136261;
  for (const char of String(id)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

export function assignTripColors(trips) {
  const used = new Set();
  return Object.fromEntries([...trips].sort((a, b) => a.id.localeCompare(b.id)).map(trip => {
    let index = hashId(trip.id) % tripPalette.length;
    while (used.has(index) && used.size < tripPalette.length) index = (index + 1) % tripPalette.length;
    used.add(index);
    return [trip.id, tripPalette[index]];
  }));
}

export function indexTripsByDate(trips) {
  const events = new Map();
  for (const trip of trips) {
    if (!trip.startDate || !trip.endDate) continue;
    const cursor = fromDateKey(trip.startDate.slice(0, 10));
    const end = fromDateKey(trip.endDate.slice(0, 10));
    while (cursor <= end) {
      const key = toDateKey(cursor);
      if (!events.has(key)) events.set(key, []);
      events.get(key).push(trip);
      cursor.setDate(cursor.getDate() + 1);
    }
  }
  return events;
}

export function getMonthGrid(month) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(first);
    day.setDate(first.getDate() + index);
    return day;
  });
}
