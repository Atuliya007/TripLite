export function isFinalItemCompletion(items, itemId, checked) {
  if (!checked || items.length === 0) return false;
  const target = items.find(item => item.id === itemId);
  if (!target || target.packed) return false;
  return items.every(item => item.id === itemId || item.packed);
}
