import { client as generatedClient } from '../generated/api/client.gen';

let configured = false;

const canonicalHeaderName = (name: string) => {
  switch (name.toLowerCase()) {
    case 'x-trpg-user-id': return 'X-TRPG-User-Id';
    case 'x-trpg-username': return 'X-TRPG-Username';
    case 'x-trpg-campaign-password': return 'X-TRPG-Campaign-Password';
    case 'content-type': return 'Content-Type';
    case 'accept': return 'Accept';
    default: return name;
  }
};

// hey-api builds a Request object before calling fetch. Bridge it back to the
// (url, init) form so browser mocks, abort signals and FormData behave exactly
// like the previous fetch-based services.
const bridgedFetch: typeof fetch = async (input, init) => {
  if (!(input instanceof Request)) {
    return globalThis.fetch(input, init);
  }
  const request = input;
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[canonicalHeaderName(key)] = value;
  });
  let body: BodyInit | undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('multipart/form-data')) {
      body = await request.clone().formData();
      delete headers['Content-Type'];
    } else if (
      contentType.includes('application/json') ||
      contentType.includes('text/plain') ||
      contentType.includes('application/x-www-form-urlencoded')
    ) {
      body = await request.clone().text();
    } else {
      body = await request.clone().blob();
    }
  }
  return globalThis.fetch(request.url, {
    method: request.method,
    headers,
    body,
    signal: request.signal,
    keepalive: request.keepalive,
    credentials: 'same-origin',
    ...init,
  });
};

export const getGeneratedApiClient = () => {
  if (!configured) {
    const origin = typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost';
    generatedClient.setConfig({
      baseUrl: origin,
      responseStyle: 'fields',
      throwOnError: true,
      credentials: 'same-origin',
      fetch: bridgedFetch,
    } as never);
    configured = true;
  }
  return generatedClient;
};
