import { useContext, useMemo, useState } from 'react';
import { ArrowUpLeft, ChevronDown, ChevronUp, Link2 } from 'lucide-react';
import { useCampaignData, useCampaignTabs } from '../../context/CampaignContext';
import { DEFAULT_SECTION_KEYS } from '../../components/common/richTextReference';
import { ExcerptContext } from './excerptContext';
import { indexSources, type PageSpan } from './documentSources';

export default function DocumentBacklinks({ id, page, wordPages }: { id: string; page: number; wordPages?: PageSpan[] }) {
  const { campaignData } = useCampaignData();
  const { openInTab } = useCampaignTabs();
  const { showNote } = useContext(ExcerptContext);
  const [expanded, setExpanded] = useState(false);
  const index = useMemo(() => indexSources(campaignData, id, wordPages), [campaignData, id, wordPages]);
  const links = index.get(page);
  if (!links?.length) return null;
  return (
    <div className="pdf-backlinks">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <Link2 size={15} />本页关联 <span className="mr-auto text-primary">{links.length}</span>
        {expanded ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
      </button>
      {expanded && links.map(({ type, id, name, section, title, itemId }) => (
        <button type="button" key={[type, id, section, itemId].join('/')} onClick={() => {
          const entity = campaignData[type].find(item => item.id === id);
          const heading = entity.sectionTitles?.[section] || DEFAULT_SECTION_KEYS[type].find(def => def.key === section)?.title;
          openInTab(type, id, name, heading?.toLowerCase(), itemId);
          showNote();
        }}>
          <span className="max-w-[55%] truncate">{name}</span>
          <span className="mr-auto truncate theme-text-secondary">{title || '未命名子项目'}</span>
          <ArrowUpLeft size={15} className="shrink-0 text-primary" />
        </button>
      ))}
    </div>
  );
}
