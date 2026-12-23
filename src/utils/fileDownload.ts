import { isAndroidOffline } from './offlineMode';

interface AndroidExportBridge {
  begin(): boolean;
  append(base64: string): boolean;
  save(name: string, mime: string): boolean;
  abort(): void;
}

declare global {
  interface Window { TRPGExport?: AndroidExportBridge }
}

// WebView cannot download blob: URLs. Keep the bridge payload under 256 KiB
// and read the next part only once the previous one has reached the cache.
export async function saveAndroidDownload(source: Blob | Response, name: string) {
  const bridge = window.TRPGExport;
  if (!bridge) throw new Error('未找到本机文件保存功能。');
  if (!bridge.begin()) throw new Error('无法开始导出，请先完成上一次保存并检查可用空间。');
  try {
    const stream = source instanceof Blob ? source.stream() : source.body;
    if (!stream) throw new Error('没有可导出的文件内容。');
    const reader = stream.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        for (let offset = 0; offset < value.length; offset += 192 * 1024) {
          const chunk = value.subarray(offset, offset + 192 * 1024);
          let binary = '';
          for (let i = 0; i < chunk.length; i += 16384) {
            binary += String.fromCharCode(...chunk.subarray(i, i + 16384));
          }
          if (!bridge.append(btoa(binary))) throw new Error('准备导出文件失败，请检查可用空间。');
        }
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }

    const type = source instanceof Blob ? source.type : source.headers.get('Content-Type');
    const mime = name.endsWith('.trpgzip') ? 'application/octet-stream' : type?.split(';')[0] || 'application/octet-stream';
    return await new Promise<boolean>((resolve, reject) => {
      const finish = (event: CustomEvent<string>) => {
        if (event.detail === 'failed') reject(new Error('文件保存失败，请检查存储位置和可用空间。'));
        else resolve(event.detail === 'saved');
      };
      window.addEventListener('trpg-export-result', finish, { once: true });
      if (!bridge.save(name, mime)) {
        window.removeEventListener('trpg-export-result', finish);
        reject(new Error('无法打开文件保存窗口。'));
      }
    });
  } catch (error) {
    bridge.abort();
    throw error;
  }
}

export function downloadBlob(blob: Blob, name: string) {
  if (isAndroidOffline) {
    void saveAndroidDownload(blob, name).catch(error => window.alert(error.message));
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadResponse(response: Response, name: string) {
  if (isAndroidOffline) return saveAndroidDownload(response, name);
  downloadBlob(await response.blob(), name);
  return true;
}
