export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      ...(method !== 'GET'
        ? {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body ?? {}),
          }
        : {}),
    });
  } catch {
    throw new ApiError(0, '서버에 연결하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
  }
  const fallback = '요청을 처리하지 못했어요. 다시 시도해 주세요.';
  let data;
  try {
    data = await response.json();
  } catch {
    // Gateways and Uvicorn can return plain text or HTML when overloaded.
    throw new ApiError(response.status, fallback);
  }
  if (!response.ok)
    throw new ApiError(
      response.status,
      typeof data?.error === 'string' ? data.error : fallback,
      typeof data?.code === 'string' ? data.code : undefined,
    );
  return data;
}

/** Schedule endpoints identify the workspace and, for link editors, the share token. */
export const scheduleUrl = (path: string, workspace: string, share?: string) =>
  `${path}?workspace=${encodeURIComponent(workspace)}${share ? `&share=${encodeURIComponent(share)}` : ''}`;
