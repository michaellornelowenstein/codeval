// quoteService.good.ts
// DEMO FILE — quality: GOOD
// Expected findings: clean. Maybe 1 NIT. Should get APPROVE.

import { Result, ok, err } from '@msi/fp-utils';
import { logger }          from '../logging/logger';
import { config }          from '../config';
import type { QuoteInput, QuoteResult, RateFactors } from './quote.types';

export interface IQuoteService {
  generateQuote(input: QuoteInput): Promise<Result<QuoteResult, QuoteError>>;
}

export type QuoteError =
  | { code: 'RATE_SERVICE_UNAVAILABLE'; cause: unknown }
  | { code: 'INVALID_INPUT';            message: string }
  | { code: 'CALCULATION_FAILED';       cause: unknown };

export class QuoteService implements IQuoteService {
  constructor(
    private readonly rateClient: IRateClient,
    private readonly auditLog:   IAuditLogger,
  ) {}

  async generateQuote(input: QuoteInput): Promise<Result<QuoteResult, QuoteError>> {
    const validation = validateQuoteInput(input);
    if (!validation.valid) {
      return err({ code: 'INVALID_INPUT', message: validation.reason });
    }

    const log = logger.child({ quoteSessionId: input.sessionId, tenantId: input.tenantId });
    log.info('Quote generation started');

    const rateResult = await this.rateClient.getFactors(input.tenantId, input.coverageType);
    if (!rateResult.ok) {
      log.error('Rate service unavailable', { cause: rateResult.error });
      return err({ code: 'RATE_SERVICE_UNAVAILABLE', cause: rateResult.error });
    }

    const premium = calculatePremium(input, rateResult.value);

    await this.auditLog.record({
      event:          'QUOTE_GENERATED',
      sessionId:      input.sessionId,
      tenantId:       input.tenantId,
      premiumCents:   Math.round(premium * 100),
    });

    log.info('Quote generation complete', { premiumCents: Math.round(premium * 100) });

    return ok({
      sessionId:    input.sessionId,
      premium,
      factors:      rateResult.value,
      generatedAt:  new Date().toISOString(),
    });
  }
}

// ─── Pure calculation — testable in isolation ──────────────────────────────

function calculatePremium(input: QuoteInput, factors: RateFactors): number {
  const base = input.coverageAmount * factors.basePremiumRate;
  const risk = base * factors.riskMultiplier;
  const tax  = risk * factors.taxRate;
  return Math.round((risk + tax) * 100) / 100;
}

function validateQuoteInput(input: QuoteInput): { valid: true } | { valid: false; reason: string } {
  if (!input.sessionId)      return { valid: false, reason: 'sessionId required' };
  if (!input.tenantId)       return { valid: false, reason: 'tenantId required' };
  if (input.coverageAmount <= 0) return { valid: false, reason: 'coverageAmount must be positive' };
  return { valid: true };
}