/** Stands in for api.anthropic.com: remembers what it was asked, and streams the answer a test wants in small pieces. */
export const KEY = 'sk-ant-api03-test';

const event = (data) => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;

/** An answer in the shape the app asks for. */
export const reply = (fields) => ({ sources: [], action: 'answer', note: '', introduction: '', reply: '', products: [], ...fields });
export const refuse = (status, type, message) => ({ status, error: { type, message } });

export function fakeClaude() {
  const claude = {
    requests: [],
    /** Set to a function that gets the request and returns a text, an object, or refuse(...). */
    answer: () => 'OK',
    usage: { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    /** Everything in a request that the AI reads, as one text. */
    read(request = claude.requests.at(-1)) {
      const parts = (content) => (typeof content === 'string' ? [content] : content.map((block) => block.text ?? `(${block.type})`));
      return [...parts(request.system), ...request.messages.flatMap((m) => parts(m.content))].join('\n');
    },
    /** The ID of the entry with these words, such as K1. */
    id(words, request) {
      const line = claude.read(request).split('\n').find((text) => /^\[[A-Z]\d*\]/.test(text) && text.includes(words));
      return line ? line.match(/^\[([A-Z]\d*)\]/)[1] : `nothing about ${words}`;
    },
    async fetch(address, options) {
      const url = new URL(address);
      if (!url.pathname.endsWith('/v1/messages')) throw new Error(`Unexpected address ${url}`);
      const failed = ({ status, error }) => Response.json({ type: 'error', error, request_id: 'req_1' }, { status, headers: { 'x-should-retry': 'false' } });
      if (new Headers(options.headers).get('authorization') !== `Bearer ${KEY}`) return failed(refuse(401, 'authentication_error', 'invalid x-api-key'));
      const request = JSON.parse(options.body);
      claude.requests.push(request);
      const answer = await claude.answer(request);
      if (answer.status) return failed(answer);
      const { text = typeof answer === 'string' ? answer : JSON.stringify(answer), stop = 'end_turn', model = request.model } = answer.raw ?? {};
      const message = { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { ...claude.usage, output_tokens: 1 } };
      const pieces = text.match(/[\s\S]{1,40}/g) ?? [];
      const events = [
        { type: 'message_start', message },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'x' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '', citations: null } },
        ...pieces.map((piece) => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: piece } })),
        { type: 'content_block_stop', index: 1 },
        { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: claude.usage },
        { type: 'message_stop' },
      ];
      return new Response(new Blob(events.map(event)).stream(), { headers: { 'content-type': 'text/event-stream' } });
    },
  };
  return claude;
}
