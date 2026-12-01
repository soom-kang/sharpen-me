// Keep each input's decimal value through pricing and budget comparisons.
// Convert to a JSON number only at the reporting boundary.
function decimal(value) {
  const [base, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = base.split('.');
  return { units: BigInt(whole + fraction), power: Number(exponent) - fraction.length };
}
const zero = decimal(0);
const decimalText = amount => `${amount.units}e${amount.power}`;
const usd = amount => Number(decimalText(amount));
function sum(...terms) {
  const power = Math.min(0, ...terms.map(term => term.power));
  const units = terms.reduce((n, term) => n + term.units * 10n ** BigInt(term.power - power), 0n);
  return { units, power };
}
function times(amount, count) {
  const factor = decimal(count);
  return { units: amount.units * factor.units, power: amount.power + factor.power };
}
const exceeds = (amount, limit) => sum(amount, times(limit, -1)).units > 0n;
function tokenCharge(tokens, pricePerMillion) {
  const charge = times(decimal(pricePerMillion), tokens);
  return { units: charge.units, power: charge.power - 6 };
}

function estimate(record, pricing) {
  const u = record.usage, p = pricing[record.provider];
  if (!u || !Number.isFinite(u.input_tokens) || !Number.isFinite(u.output_tokens)) return null;
  const cached = u.cached_input_tokens ?? u.cache_read_input_tokens ?? 0;
  const created = u.cache_write_input_tokens ?? u.cache_creation_input_tokens ?? 0;
  const uncached = record.provider === 'codex' ? u.input_tokens - cached - created : u.input_tokens;
  if (uncached < 0) return null;
  const longWrite = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  return sum(tokenCharge(uncached, p.input), tokenCharge(cached, p.cacheRead),
    tokenCharge(created - longWrite, p.cacheWrite), tokenCharge(longWrite, p.cacheWriteLong ?? p.cacheWrite),
    tokenCharge(u.output_tokens, p.output));
}

export function focusedEstimateUsd(record, pricing) {
  const amount = estimate(record, pricing);
  return amount === null ? null : usd(amount);
}

export function focusedBudget(plan, matrix, records) {
  const attempted = records.filter(r => r.providerCalled);
  const missingUsage = [];
  const spent = sum(...attempted.map(record => {
    const amount = estimate(record, plan.pricing);
    if (amount === null) missingUsage.push(record.id);
    return amount ?? zero;
  }));
  const cumulative = sum(spent, decimal(plan.priorDiagnostic.apiEquivalentUsd));
  // Reserve each lane's highest short-cache-write estimate for its uncalled slots.
  const remaining = sum(...['codex', 'claude'].map(provider => {
    const lane = attempted.filter(r => r.provider === provider), p = plan.pricing[provider];
    let high = decimal(0.4);
    for (const record of lane) {
      const u = record.usage ?? {};
      const input = (u.input_tokens ?? 0) + (provider === 'claude' ? (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) : 0);
      const charge = sum(tokenCharge(input, p.cacheWrite), tokenCharge(u.output_tokens ?? 0, p.output));
      if (exceeds(charge, high)) high = charge;
    }
    return times(high, matrix.filter(m => m.provider === provider).length - lane.length);
  }));
  const projected = sum(cumulative, remaining);
  const projectedTotalUsd = usd(projected);
  const budgetDelta = sum(projected, times(decimal(plan.managementBudgetUsd), -1));
  const overBudget = budgetDelta.units > 0n;
  const budgetExcessUsdExact = overBudget && projectedTotalUsd === plan.managementBudgetUsd ? decimalText(budgetDelta) : null;
  return { overBudget, budgetExcessUsdExact, costs: {
    apiEquivalentUsd: usd(spent), priorDiagnosticUsd: plan.priorDiagnostic.apiEquivalentUsd,
    cumulativeApiEquivalentUsd: usd(cumulative), remainingProjectionUsd: usd(remaining), projectedTotalUsd, missingUsage,
    reportedClaudeUsd: attempted.filter(r => r.provider === 'claude').reduce((total, r) => total + (r.reportedCostUsd ?? 0), 0),
    managementBudgetUsd: plan.managementBudgetUsd, hardBillingCap: false,
  } };
}
