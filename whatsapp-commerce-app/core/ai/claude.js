/** Asks Claude, the AI behind suggested and automatic replies. */
import { AppError, parseJson } from '../lib/util.js';
import { MINUTE } from '../lib/time.js';

/** What the owner can choose from. Prices are US dollars for a million tokens, a token being about four letters. */
export const MODELS = [
  { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', about: 'the most careful', price: { input: 4, output: 20, read: 0.2, write: 5 } },
  { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', about: 'half the price', price: { input: 2, output: 10, read: 0.1, write: 2.5 } },
  // A request of more than 100,000 tokens costs five times as much here.
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', about: 'the cheapest, for simple questions', price: { input: 0.1, output: 0.5, read: 0.01, write: 0.125 }, long: 5 },
];
// Another model may step in when the first one declines. Its price is rather guessed too high than too low.
const STAND_IN = { input: 5, output: 25, read: 0.5, write: 6.25 };

export function costOf({ model: main, usage }) {
  const attempts = usage.iterations?.length ? usage.iterations : [usage];
  return attempts.reduce((sum, attempt) => {
    const model = MODELS.find((m) => (attempt.model ?? main).startsWith(m.id));
    const { input, output, read, write } = model?.price ?? STAND_IN;
    const cached = attempt.cache_read_input_tokens ?? 0;
    const saved = attempt.cache_creation_input_tokens ?? 0;
    const times = model?.long && attempt.input_tokens + cached + saved > 100_000 ? model.long : 1;
    return sum + (times * (attempt.input_tokens * input + attempt.output_tokens * output + cached * read + saved * write)) / 1e6;
  }, 0);
}

/** `lasting` means that it will not go away by itself, so the owner has to know. */
const problem = (message, { code = 'ai', lasting = false } = {}) => new AppError(message, { code, detail: { lasting } });

const TOO_MUCH = 'That is too much for Claude to read in one go.';

function explain({ type, errorCode, apiMessage }) {
  switch (type) {
    case 'authentication_error':
      return problem('Claude does not accept your key. Create a new one at platform.claude.com and connect it again.', { code: 'ai_key', lasting: true });
    case 'billing_error':
      return problem('Your Claude account has no credit left, or a payment failed. Look under Billing at platform.claude.com.', { code: 'ai_credit', lasting: true });
    case 'not_found_error':
      return problem('Your Claude account cannot use this model. Choose another one under Model and cost.', { lasting: true });
    case 'request_too_large':
      return problem(TOO_MUCH);
    case 'rate_limit_error':
      return errorCode === 'enforced_spend_limit_reached'
        ? problem('Your Claude account has reached its limit for this month. Look under Limits at platform.claude.com.', { code: 'ai_credit', lasting: true })
        : problem('Claude gets too many requests from your account right now. Please try again in a minute.');
    case 'invalid_request_error':
    case 'permission_error':
      return problem(`Claude did not accept the request. It says: “${apiMessage ?? 'no reason given'}”`, { lasting: true });
    default:
      return problem('Claude cannot be reached right now. Please try again in a few minutes.');
  }
}

export function claude({ fetch }) {
  // It takes a moment to load, and many shops never switch the AI on.
  let kit;

  /**
   * Sends one question and waits for the whole answer: text, or an object when there is a schema.
   * What it costs is added to `bill`, also when the answer turns out to be of no use.
   */
  return async function ask({ key, model, system, content, schema, effort = 'medium', most = 16_000, wait = 3 * MINUTE }, bill = {}) {
    kit ??= await import('@anthropic-ai/sdk');
    const client = new kit.default({ apiKey: key, fetch, maxRetries: 2, timeout: wait });
    const request = {
      model,
      max_tokens: most,
      system,
      messages: [{ role: 'user', content }],
      output_config: { effort, ...(schema && { format: { type: 'json_schema', schema } }) },
      // If Claude's safety checks stop this model, another one gets to answer.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    };
    for (let attempt = 1; ; attempt++) {
      let message;
      try {
        message = await client.beta.messages.stream(request, { signal: AbortSignal.timeout(wait) }).finalMessage();
      } catch (error) {
        throw error instanceof kit.APIError ? explain(error) : error;
      }
      bill.cost = (bill.cost ?? 0) + costOf(message);
      bill.model = message.model;
      // There is more than one piece when another model had to go on halfway.
      const pieces = message.content.filter((block) => block.type === 'text').map((block) => block.text);
      const text = pieces.join('');
      const stop = message.stop_reason;
      if (stop === 'refusal') throw problem('Claude did not want to answer this.', { code: 'ai_refused' });
      if (stop === 'model_context_window_exceeded') throw problem(TOO_MUCH);
      if (!schema) return { text, cut: stop === 'max_tokens' };
      const answer = stop === 'end_turn' && (parseJson(text) ?? parseJson(pieces.at(-1)));
      if (answer) return answer;
      // Now and then an answer does not come out in the shape we asked for. Asking again usually helps.
      if (stop === 'max_tokens' || attempt > 1) throw problem('Claude could not finish its answer. Please try again.');
    }
  };
}
