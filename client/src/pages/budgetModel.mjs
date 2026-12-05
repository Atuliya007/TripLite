export function calculateTripBudget(trip, expenses) {
  if (!trip) return { budget: 0, spent: 0, exceeded: false, percentage: 0, amountExceeded: 0 };
  const budget = Number(trip.budget) || 0;
  const tripExpenses = expenses.filter(expense => expense.tripId === trip.id);
  const spent = tripExpenses.reduce((total, expense) => total + (Number(expense.amount) || 0), 0);
  const precisionAllowance = Number.EPSILON * Math.max(1, budget, spent) * Math.max(4, tripExpenses.length * 2);
  const exceeded = budget > 0 && spent - budget > precisionAllowance;
  return {
    budget,
    spent,
    exceeded,
    amountExceeded: exceeded ? spent - budget : 0,
  };
}

export function shouldShowBudgetAlert({ exceeded, alreadyAlerted }) {
  return Boolean(exceeded) && !alreadyAlerted;
}
