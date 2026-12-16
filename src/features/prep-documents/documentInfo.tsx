import { BookOpen, FileText } from 'lucide-react';
import type { CampaignAttachment } from '../../services/campaignAttachmentService';

export function DocumentIcon({ type, size = 16 }: { type: CampaignAttachment['type']; size?: number }) {
  const Icon = type === 'chm' ? BookOpen : FileText;
  const color = { pdf: 'text-red-500', docx: 'text-blue-500', chm: 'text-teal-600' };
  return <Icon size={size} className={`shrink-0 ${color[type]}`} />;
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
