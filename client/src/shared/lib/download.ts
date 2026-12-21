import { http } from '@/shared/api/http';

/** Downloads a binary report through the authenticated client (Bearer token, no cookies). */
export async function downloadFile(path: string, filename: string, params?: Record<string, string | undefined>): Promise<void> {
  const res = await http.get(path, { params, responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
