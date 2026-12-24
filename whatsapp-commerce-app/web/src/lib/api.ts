import type { Call, Policy, Uploaded } from './types';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

/** For react-query: try once more after a hiccup, but not after a clear answer such as "not found". */
export const retry = (failures: number, error: Error) => failures < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500);

async function read<T>(request: Promise<Response>): Promise<T> {
  let response: Response;
  try {
    response = await request;
  } catch {
    throw new ApiError('No connection. Check your internet and try again.', 0, 'offline');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && !location.pathname.startsWith('/shop')) window.dispatchEvent(new Event('signed-out'));
    throw new ApiError(data?.error?.message ?? 'Something went wrong. Please try again.', response.status, data?.error?.code ?? 'server');
  }
  return data as T;
}

/** One key stands for one wish, such as one broadcast. When the connection drops and someone tries again, the server still does it only once. */
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

export const api = <T = unknown>(method: string, path: string, body?: unknown, key?: string) =>
  read<T>(
    fetch(`/api${path}`, {
      method,
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(key && { 'x-request-key': key }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

export const get = <T>(path: string) => api<T>('GET', path);
export const post = <T = unknown>(path: string, body: unknown = {}, key?: string) => api<T>('POST', path, body, key);

// What was sent last without getting an answer. It may have arrived all the same.
let unsure = { what: '', key: '', at: 0 };
const TRIES_AGAIN = 5 * 60_000;

/** For everything that goes to a customer: sending the same again after the connection dropped does not make it arrive twice. */
export async function sendOnce<T = unknown>(path: string, body: unknown = {}) {
  const what = `${path} ${JSON.stringify(body)}`;
  const key = unsure.what === what && Date.now() - unsure.at < TRIES_AGAIN ? unsure.key : newKey();
  try {
    const answer = await post<T>(path, body, key);
    if (unsure.key === key) unsure = { what: '', key: '', at: 0 };
    return answer;
  } catch (error) {
    unsure = { what, key, at: Date.now() };
    throw error;
  }
}

export const put = <T = unknown>(path: string, body: unknown = {}) => api<T>('PUT', path, body);
export const patch = <T = unknown>(path: string, body: unknown) => api<T>('PATCH', path, body);
export const remove = (path: string) => api('DELETE', path);

export function upload(file: Blob, { purpose = '', filename = '' } = {}) {
  const name = filename || (file instanceof File ? file.name : 'file');
  const query = new URLSearchParams({ filename: name, ...(purpose && { purpose }) });
  return read<Uploaded>(fetch(`/api/media?${query}`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file }));
}

/** Adds a file to what the AI knows about the shop. */
export const sendPolicy = (file: File) => read<Policy>(fetch(`/api/ai/policies/file?${new URLSearchParams({ filename: file.name })}`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file }));

/** Saves what was recorded of a call. */
export const sendSound = (call: string, sound: Blob) => read<Call>(fetch(`/api/calls/${call}/recording`, { method: 'POST', headers: { 'content-type': sound.type }, body: sound }));

export const mediaUrl = (id: string) => `/media/${id}`;
export const queryText = (values: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(values).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
