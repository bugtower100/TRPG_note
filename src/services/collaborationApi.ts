import { LeaseLostError, VersionConflictError } from './conflictError';

export interface LeaseInfo {
  username?: string;
  expiresAt?: number | null;
}

export interface CollaborationErrorPayload<TRemote> {
  error?: string;
  activeLease?: LeaseInfo;
  version?: number;
  remote?: TRemote | null;
}

export const unwrapGeneratedResponse = <T>(result: { data?: T; error?: unknown }): T => {
  if (result.error) {
    throw result.error;
  }
  return result.data as T;
};

export function parseCollaborationErrorPayload<TRemote>(
  raw: unknown,
  remoteFieldNames: string[]
): CollaborationErrorPayload<TRemote> | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const payload = raw as Record<string, unknown>;
  let remote: TRemote | null = null;
  for (const key of remoteFieldNames) {
    if (key in payload) {
      remote = (payload[key] as TRemote) ?? null;
      break;
    }
  }
  return {
    error: typeof payload.error === 'string' ? payload.error : undefined,
    activeLease:
      payload.activeLease && typeof payload.activeLease === 'object'
        ? (payload.activeLease as LeaseInfo)
        : undefined,
    version: typeof payload.version === 'number' ? payload.version : undefined,
    remote,
  };
}

export function rethrowGeneratedCollaborationError<TRemote>(
  error: unknown,
  options: {
    remoteFieldNames: string[];
    messageFromPayload: (
      payload: CollaborationErrorPayload<TRemote> | null,
      fallbackText: string,
      status: number
    ) => string;
  }
): never {
  const parsedPayload = parseCollaborationErrorPayload<TRemote>(error, options.remoteFieldNames);
  const status =
    typeof (error as { status?: unknown } | null)?.status === 'number'
      ? Number((error as { status?: number }).status)
      : 500;
  const fallbackText = error instanceof Error ? error.message : '';
  const message = options.messageFromPayload(parsedPayload, fallbackText, status);
  if (parsedPayload?.error === 'lease_missing' || parsedPayload?.error === 'lease_conflict') {
    throw new LeaseLostError(message);
  }
  if (parsedPayload?.error === 'version_conflict') {
    throw new VersionConflictError<TRemote>(message, {
      version: parsedPayload.version,
      remote: parsedPayload.remote ?? null,
    });
  }
  throw new Error(message);
}

export async function callGeneratedCollaboration<TResponse, TRemote>(
  run: () => Promise<{ data?: unknown }>,
  options: Parameters<typeof rethrowGeneratedCollaborationError<TRemote>>[1],
  releasing = false
): Promise<TResponse> {
  try {
    return (await run()).data as TResponse;
  } catch (error) {
    const failure = error as { status?: number; error?: string };
    if (releasing && failure?.status === 409 && failure.error === 'lease_missing') return;
    rethrowGeneratedCollaborationError(error, options);
  }
}
