// quoteService.bad.ts
// DEMO FILE — quality: BAD
// Expected findings: BLOCKER (API key), MAJOR (any types, no error handling,
//                   empty catch), MINOR (console.log, hardcoded URL), NIT (naming)

import axios from 'axios';

// BLOCKER: OpenAI key committed
const OPENAI_KEY = 'sk-proj-abc123def456ghi789jkl012mno345pqr678stu901vwx234yz';

// BLOCKER: Anthropic key committed  
const ANTHROPIC_KEY = 'sk-ant-api03-realKeyHereDoNotCommit-xxxxxxxxxxxxxxxxxxx';

export class QuoteService {
  // MAJOR: any everywhere — defeats TypeScript entirely
  async generateQuote(input: any): Promise<any> {
    console.log('generating quote for', input);

    let result: any;

    try {
      // MINOR: hardcoded URL — will break in prod
      const resp = await axios.post('http://localhost:3000/api/ai/complete', {
        prompt: input.description,
        apiKey: OPENAI_KEY,
      });

      result = resp.data;
    } catch (e) {
      // MAJOR: empty catch — caller gets undefined, not an error
    }

    // MAJOR: no null check before accessing result
    const premium = result.premium;

    // BLOCKER: hardcoded insurance factor
    const finalPremium = premium * 1.085;

    console.log('quote result:', finalPremium);

    return {
      premium: finalPremium,
      // TODO: add coverage breakdown
      // FIXME: rounding is wrong for large premiums
    };
  }

  // MAJOR: fire-and-forget without error handling
  logQuoteEvent(quoteId: string, event: any) {
    fetch(`http://localhost:4000/events`, {
      method: 'POST',
      body: JSON.stringify({ quoteId, event }),
    });
    // no await, no catch — errors silently dropped
  }

  // NIT: poorly named, unclear intent
  async doThing(x: any): Promise<any> {
    return x;
  }
}