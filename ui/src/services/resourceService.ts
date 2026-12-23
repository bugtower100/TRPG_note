import {
  createResourceFolder as createGeneratedResourceFolder,
  deleteResourcesBatch as deleteGeneratedResourcesBatch,
  deleteResourcesFileFilepath as deleteGeneratedResource,
  deleteResourceFolder as deleteGeneratedResourceFolder,
  listResources as listGeneratedResources,
  moveResource as moveGeneratedResource,
  renameResource as renameGeneratedResource,
  renameResourceFolder as renameGeneratedResourceFolder,
  uploadResource as uploadGeneratedResource,
} from '../generated/api';
import { getGeneratedApiClient } from './generatedApiClient';

export interface UploadedResource {
  ref: string;
  url: string;
  displayName: string;
  renameToken?: string;
}

export interface ResourceItem extends UploadedResource {
  size: number;
  updatedAt: number;
  parentPath: string;
}

export interface ResourceFolder {
  path: string;
  name: string;
  parentPath: string;
  updatedAt: number;
}

export interface ResourceListResult {
  folders: ResourceFolder[];
  items: ResourceItem[];
}

export interface ResourceTreeNode {
  path: string;
  name: string;
  folders: ResourceTreeNode[];
  items: ResourceItem[];
}

export const RESOURCE_ROOT_PATH = 'graph_assets';
export const RESOURCE_ROOT_LABEL = '全部资源';

const MAX_IMAGE_EDGE = 1600;
const DEFAULT_WEBP_QUALITY = 0.82;

const fallbackDisplayName = (ref: string) => {
  const name = ref.split('/').pop() || ref;
  return name.replace(/\.[^.]+$/, '');
};

const normalizeFolderPath = (rawPath?: string) => {
  const value = String(rawPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!value || value === '.') return RESOURCE_ROOT_PATH;
  return value.startsWith(`${RESOURCE_ROOT_PATH}/`) || value === RESOURCE_ROOT_PATH
    ? value
    : `${RESOURCE_ROOT_PATH}/${value}`;
};

export const buildResourceFileUrl = (ref: string) => {
  const path = String(ref || '').trim().replace(/^\/+/, '');
  const encoded = path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `/api/resources/file/${encoded}`;
};

export const joinResourceFolderPath = (basePath: string, folderName: string) => {
  const base = normalizeFolderPath(basePath);
  const name = String(folderName || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!name) return base;
  return normalizeFolderPath(`${base}/${name}`);
};

export const resourceFolderDisplayName = (path: string) => (
  path === RESOURCE_ROOT_PATH ? RESOURCE_ROOT_LABEL : path.replace(`${RESOURCE_ROOT_PATH}/`, '')
);

export const filterResourceItems = (
  items: ResourceItem[],
  selectedFolderPath: string,
  keyword?: string
) => {
  const folderPath = normalizeFolderPath(selectedFolderPath);
  const keywordText = keyword?.trim().toLowerCase() || '';
  return items.filter((item) => {
    const inFolder = folderPath === RESOURCE_ROOT_PATH
      ? true
      : item.parentPath === folderPath || item.parentPath.startsWith(`${folderPath}/`);
    if (!inFolder) return false;
    if (!keywordText) return true;
    return (
      item.displayName.toLowerCase().includes(keywordText) ||
      item.ref.toLowerCase().includes(keywordText) ||
      item.parentPath.toLowerCase().includes(keywordText)
    );
  });
};

export const flattenResourceFolders = (folders: ResourceFolder[]) => {
  const all = [
    { path: RESOURCE_ROOT_PATH, name: RESOURCE_ROOT_LABEL, parentPath: '', updatedAt: 0 },
    ...folders,
  ];
  return all.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
};

export const buildResourceTree = (
  folders: ResourceFolder[],
  items: ResourceItem[],
  keyword?: string
): ResourceTreeNode => {
  const keywordText = keyword?.trim().toLowerCase() || '';
  const root: ResourceTreeNode = {
    path: RESOURCE_ROOT_PATH,
    name: RESOURCE_ROOT_LABEL,
    folders: [],
    items: [],
  };
  const folderMap = new Map<string, ResourceTreeNode>([[RESOURCE_ROOT_PATH, root]]);

  [...folders]
    .sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'))
    .forEach((folder) => {
      folderMap.set(folder.path, {
        path: folder.path,
        name: folder.name,
        folders: [],
        items: [],
      });
    });

  [...folders]
    .sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'))
    .forEach((folder) => {
      const parent = folderMap.get(folder.parentPath || RESOURCE_ROOT_PATH) || root;
      const current = folderMap.get(folder.path);
      if (current) {
        parent.folders.push(current);
      }
    });

  [...items]
    .sort((a, b) => {
      if (a.parentPath !== b.parentPath) {
        return a.parentPath.localeCompare(b.parentPath, 'zh-CN');
      }
      if (a.updatedAt !== b.updatedAt) {
        return b.updatedAt - a.updatedAt;
      }
      return a.displayName.localeCompare(b.displayName, 'zh-CN');
    })
    .forEach((item) => {
      const parent = folderMap.get(item.parentPath || RESOURCE_ROOT_PATH) || root;
      parent.items.push(item);
    });

  if (!keywordText) return root;

  const filterNode = (node: ResourceTreeNode): ResourceTreeNode | null => {
    const folderMatched = node.path !== RESOURCE_ROOT_PATH && node.name.toLowerCase().includes(keywordText);
    if (folderMatched) {
      return node;
    }
    const filteredFolders = node.folders
      .map((folder) => filterNode(folder))
      .filter((folder): folder is ResourceTreeNode => Boolean(folder));
    const filteredItems = node.items.filter((item) => (
      item.displayName.toLowerCase().includes(keywordText) ||
      item.ref.toLowerCase().includes(keywordText)
    ));
    if (filteredFolders.length === 0 && filteredItems.length === 0 && node.path !== RESOURCE_ROOT_PATH) {
      return null;
    }
    return {
      ...node,
      folders: filteredFolders,
      items: filteredItems,
    };
  };

  return filterNode(root) || root;
};

export const resourceService = {
  async compressImage(file: File): Promise<File> {
    if (file.type === 'image/webp') return file;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('read_failed'));
      reader.readAsDataURL(file);
    });
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('decode_failed'));
      img.src = dataUrl;
    });
    const ratio = Math.min(1, MAX_IMAGE_EDGE / Math.max(image.width || 1, image.height || 1));
    const width = Math.max(1, Math.round(image.width * ratio));
    const height = Math.max(1, Math.round(image.height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      return file;
    }
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((nextBlob) => resolve(nextBlob), 'image/webp', DEFAULT_WEBP_QUALITY);
    });
    if (!blob) return file;
    const filenameBase = (file.name || 'image').replace(/\.[^.]+$/, '');
    return new File([blob], `${filenameBase}.webp`, {
      type: 'image/webp',
      lastModified: Date.now(),
    });
  },

  async list(): Promise<ResourceListResult> {
    try {
      const result = await listGeneratedResources({ client: getGeneratedApiClient() });
      const data = (result.data ?? {}) as Record<string, unknown>;
      const folders = Array.isArray(data?.folders) ? data.folders : [];
      const items = Array.isArray(data?.items) ? data.items : [];
      return {
        folders: folders.map((folder: any) => ({
          path: normalizeFolderPath(folder.path),
          name: String(folder.name || normalizeFolderPath(folder.path).split('/').pop() || ''),
          parentPath: normalizeFolderPath(folder.parentPath),
          updatedAt: Number(folder.updatedAt || Date.now()),
        })),
        items: items.map((item: any) => ({
          ref: String(item.ref || ''),
          url: String(item.url || ''),
          displayName: String(item.displayName || fallbackDisplayName(String(item.ref || ''))),
          size: Number(item.size || 0),
          updatedAt: Number(item.updatedAt || Date.now()),
          parentPath: normalizeFolderPath(item.parentPath),
        })),
      };
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : 'list_failed');
    }
  },

  async upload(file: File, folderPath?: string, pastePrefix?: string): Promise<UploadedResource> {
    const compressedFile = await this.compressImage(file);
    // Clipboard files can lack the extension required by the upload endpoint.
    const format = pastePrefix && /^image\/(png|jpe?g|webp)$/.exec(compressedFile.type)?.[1];
    const uploadFile = format
      ? new File([compressedFile], `image.${format}`, { type: compressedFile.type, lastModified: compressedFile.lastModified })
      : compressedFile;
    const uploadBody = {
      file: uploadFile,
      folderPath: normalizeFolderPath(folderPath),
      pastePrefix: pastePrefix || undefined,
    };
    try {
      const result = await uploadGeneratedResource({
        client: getGeneratedApiClient(),
        body: uploadBody as unknown as Blob,
      });
      return (result.data ?? {}) as unknown as UploadedResource;
    } catch (error) {
      const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
      throw new Error(payload?.error || 'upload_failed');
    }
  },

  async renameImage({ ref, renameToken }: UploadedResource, name: string): Promise<UploadedResource> {
    try {
      const result = await renameGeneratedResource({
        client: getGeneratedApiClient(),
        body: { ref, renameToken, name },
      });
      return (result.data ?? {}) as unknown as UploadedResource;
    } catch (error) {
      const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
      switch (payload?.error) {
        case 'image_name_exists': throw new Error('已有同名图片，请换个名称。');
        case 'invalid_image_name': throw new Error('名称过长或包含无效字符。');
        case 'invalid_rename_token':
        case 'image_not_found': throw new Error('图片已变更或改名已失效。');
        default: throw new Error('保存失败，请稍后重试。');
      }
    }
  },

  async deleteOne(ref: string): Promise<void> {
    try {
      await deleteGeneratedResource({
        client: getGeneratedApiClient(),
        path: { filepath: ref },
      });
    } catch (error) {
      const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
      throw new Error(payload?.error || '资源删除失败');
    }
  },

  async deleteMany(refs: string[]): Promise<{ failed: string[]; blocked: string[] }> {
    try {
      const result = await deleteGeneratedResourcesBatch({
        client: getGeneratedApiClient(),
        body: { refs },
      });
      const data = (result.data ?? {}) as { failed?: string[]; blocked?: string[] };
      return { failed: data.failed ?? [], blocked: data.blocked ?? [] };
    } catch (error) {
      const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
      throw new Error(payload?.error || '资源删除失败');
    }
  },

  async createFolder(path: string): Promise<void> {
    try {
      await createGeneratedResourceFolder({
        client: getGeneratedApiClient(),
        body: { path: normalizeFolderPath(path) },
      });
    } catch (error) {
      throw new Error('create_folder_failed');
    }
  },

  async moveMany(refs: string[], targetFolder: string): Promise<{ moved: Array<{ from: string; to: string }>; failed: string[] }> {
    try {
      const result = await moveGeneratedResource({
        client: getGeneratedApiClient(),
        body: { refs, targetFolder: normalizeFolderPath(targetFolder) },
      });
      const data = (result.data ?? {}) as { moved?: Array<{ from: string; to: string }>; failed?: string[] };
      return { moved: data.moved ?? [], failed: data.failed ?? [] };
    } catch (error) {
      const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
      throw new Error(payload?.error || '资源移动失败');
    }
  },

  async renameFolder(path: string, newName: string): Promise<void> {
    try {
      await renameGeneratedResourceFolder({
        client: getGeneratedApiClient(),
        body: { path: normalizeFolderPath(path), newName: String(newName || '').trim() },
      });
    } catch {
      throw new Error('rename_folder_failed');
    }
  },

  async deleteFolder(path: string): Promise<void> {
    try {
      await deleteGeneratedResourceFolder({
        client: getGeneratedApiClient(),
        path: { filepath: normalizeFolderPath(path) },
      });
    } catch (error) {
      const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
      throw new Error(payload?.error || '分类删除失败');
    }
  },
};
