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

export const api = <T = unknown>(method: string, path: string, body?: unknown) =>
  read<T>(
    fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

export const get = <T>(path: string) => api<T>('GET', path);
export const post = <T = unknown>(path: string, body: unknown = {}) => api<T>('POST', path, body);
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
