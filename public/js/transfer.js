// Uploads with progress. fetch() can't report upload progress, so this uses XMLHttpRequest.
import { ApiError } from './lib.js';

/** PUTs a File/Blob as the raw body. onProgress(sentBytes, totalBytes). Returns the JSON reply. */
export function putFile(url, file, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded, e.total);
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else {
        if (xhr.status === 401) window.dispatchEvent(new Event('tether:signedout'));
        reject(new ApiError(data.error || `Upload failed (${xhr.status})`, xhr.status));
      }
    };
    xhr.onerror = () => reject(new ApiError('Lost the connection to the laptop. Check Tailscale on this device.', 0));
    xhr.onabort = () => reject(new ApiError('Cancelled.', 0));
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(file);
  });
}

/** Runs async jobs with at most `limit` in flight. */
export async function pool(items, limit, worker) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const item = items[i++]; await worker(item); }
  }));
}
