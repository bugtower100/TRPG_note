import { createContext, type Dispatch, type SetStateAction } from 'react';
import type { DocumentSource, SourceLink } from './documentSources';

export interface ExcerptTarget {
  id: string;
  insert: (text: string, source?: SourceLink) => boolean;
}

export const OpenDocumentContext = createContext<(source: DocumentSource) => void>(null);

export const ExcerptContext = createContext<{
  target: ExcerptTarget | null;
  setTarget: Dispatch<SetStateAction<ExcerptTarget | null>>;
  showNote: () => void;
  source: DocumentSource | null;
  setSource: Dispatch<SetStateAction<DocumentSource | null>>;
} | null>(null);
