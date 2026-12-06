import type { AttachmentItem } from '../types';

let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export async function apiRequest<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  if (options.body && !(options.body instanceof ArrayBuffer) && !(options.body instanceof Blob) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers, credentials: 'include' });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }

  if (!res.ok) {
    const errMsg = (data as { error?: string })?.error || `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

/**
 * Chunked file upload supporting up to 2 GB video files and batch uploads (up to 100 images).
 */
export async function uploadFileChunked(
  chatId: string | null,
  file: File,
  attachmentKind: 'general' | 'payment_proof' | 'design_proof' | 'final_delivery' | 'voice_note' | 'field_work',
  onProgress?: (percent: number) => void
): Promise<AttachmentItem & { download_url: string }> {
  const isFieldScope = attachmentKind === 'field_work' || chatId === null;
  const initRes = await apiRequest<{ uploadId: string; maxChunkBytes: number }>('/api/uploads/init', {
    method: 'POST',
    body: JSON.stringify({
      chatId: isFieldScope ? null : chatId,
      scope: isFieldScope ? 'field_work' : 'chat',
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalSize: file.size,
      attachmentKind,
    }),
  });

  const chunkSize = initRes.maxChunkBytes || 4 * 1024 * 1024;
  let offset = 0;

  while (offset < file.size) {
    const slice = file.slice(offset, Math.min(file.size, offset + chunkSize));
    const buf = await slice.arrayBuffer();
    const headers = new Headers({
      'Content-Type': 'application/octet-stream',
    });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const chunkRes = await fetch(`/api/uploads/${initRes.uploadId}/chunk`, {
      method: 'PUT',
      headers,
      credentials: 'include',
      body: buf,
    });
    if (!chunkRes.ok) {
      const errData = await chunkRes.json().catch(() => ({}));
      throw new Error(errData.error || 'Chunk upload failed.');
    }
    offset += slice.size;
    if (onProgress) {
      onProgress(Math.round((offset / file.size) * 100));
    }
  }

  return apiRequest<AttachmentItem & { download_url: string }>(
    `/api/uploads/${initRes.uploadId}/complete`,
    { method: 'POST' }
  );
}
