import { portalMessage } from '../utils/portalMessage';
import { getAuthErrorMessage } from '../utils/authErrorMessage';

const getResponseError = (body: unknown) => {
  const message = getAuthErrorMessage(body, '');
  if (!message || !body || typeof body !== 'object') return message;
  const reference = (body as { errorReference?: unknown }).errorReference;
  if (typeof reference !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reference)) return message;
  return `${message} Reference: ${reference}`;
};

export const getSupabaseFunctionErrorMessage = async (error: any, fallback: string) => {
  const response = error?.context;
  if (response && typeof response.json === 'function') {
    try {
      const body = await (typeof response.clone === 'function' ? response.clone() : response).json();
      const message = getResponseError(body);
      if (message) return portalMessage(message, fallback);
    } catch {
      // Fall through to text/message parsing below.
    }
  }

  if (response && typeof response.text === 'function') {
    try {
      const text = await (typeof response.clone === 'function' ? response.clone() : response).text();
      if (text) {
        try {
          const body = JSON.parse(text);
          const message = getResponseError(body);
          if (message) return portalMessage(message, fallback);
        } catch {
          return portalMessage(getAuthErrorMessage(text, fallback), fallback);
        }
      }
    } catch {
      // Fall through to the generic message.
    }
  }

  return portalMessage(getAuthErrorMessage(error, fallback), fallback);
};
