import { client as generatedClient } from '../generated/api/client.gen';

let configured = false;

export const getGeneratedApiClient = () => {
  if (!configured) {
    generatedClient.setConfig({
      baseUrl: globalThis.location?.origin ?? 'http://localhost',
      credentials: 'same-origin',
      responseStyle: 'fields',
      throwOnError: true,
    });
    generatedClient.interceptors.error.use((error, response) => {
      if (!response || error instanceof Error) return error;
      return typeof error === 'object' && error !== null
        ? { ...error, status: response.status }
        : { error, status: response.status, plainText: true };
    });
    configured = true;
  }
  return generatedClient;
};
