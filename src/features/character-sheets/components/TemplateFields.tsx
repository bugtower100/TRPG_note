import type { CharacterSheetDocument } from '../../../generated/api';
import { parseSource, type SourceLink } from '../../prep-documents/documentSources';
import { formatCharacterSheetSystem, getNumberValue, getRecord, getStringValue, isBuiltinSystem, sheetDataKey } from '../utils';
import { readField, savedTemplate, type TemplateField } from '../templates';

interface Props {
  sheet: CharacterSheetDocument;
  onChange?: (section: string, key: string, value: string | number) => void;
}

function calculated(field: TemplateField, data: Record<string, unknown>) {
  const total = field.sum!.reduce((sum, key) => sum + getNumberValue(readField(data, key)), field.offset ?? 0);
  return Math.floor(total / (field.divideBy ?? 1));
}

export function SheetTemplateLabel({ sheet }: Pick<Props, 'sheet'>) {
  const snapshot = getRecord(sheet.payload[sheetDataKey(sheet.system)]?.sheetTemplate);
  const name = getStringValue(snapshot.name);
  const system = formatCharacterSheetSystem(sheet.system);
  if (!name || (isBuiltinSystem(sheet.system) && snapshot.id === sheet.system)) return system;
  return `${name} · ${system}`;
}

export default function TemplateFields({ sheet, onChange }: Props) {
  const data = getRecord(sheet.payload[sheetDataKey(sheet.system)]);
  const snapshot = savedTemplate(data, sheet.system);
  if (!snapshot) return isBuiltinSystem(sheet.system) ? null :
    <p role="alert" className="text-sm theme-text-secondary">角色卡缺少有效模板，请检查原卡或重新导入附带模板的卡片。</p>;
  const values = getRecord(data.extra);
  const source = data.noteSource as SourceLink;
  const groups = onChange || !isBuiltinSystem(sheet.system) ? snapshot.template.groups :
    snapshot.template.groups.filter(group => group.fields.some(field => field.type === 'calculated' || !!String(values[field.key] ?? '')));
  const hasSource = typeof source?.label === 'string' && typeof source.href === 'string' && parseSource(source.href);
  if (!groups.length && !hasSource) return null;
  return (
    <section className="min-w-0 space-y-3 break-words text-sm">
      {groups.map(group => (
        <div key={group.fields[0].key} className="space-y-2">
          <h3 className="font-medium">{group.title}</h3>
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fit,minmax(min(100%,max(120px,calc(${100 / group.columns}% - 8px))),1fr))` }}>
            {group.fields.map(field => {
              const formula = field.type === 'calculated';
              const value = formula ? calculated(field, data) : values[field.key];
              return (
                <label key={field.key} className="min-w-0 space-y-1">
                  <span className="block theme-text-secondary">{field.label}{formula && ' · 自动'}</span>
                  {onChange && !formula ? (
                    <input type={field.type} className="w-full rounded border border-theme bg-transparent px-2 py-1.5"
                      value={String(value ?? '')} onChange={event => onChange('extra', field.key,
                        field.type === 'number' ? Number(event.target.value) : event.target.value)} />
                  ) : <span className="block break-words">{String(value ?? '') || '—'}</span>}
                </label>
              );
            })}
          </div>
        </div>
      ))}
      {hasSource && <a className="block truncate text-xs text-primary underline" href={source.href} title={source.label}>{source.label}</a>}
    </section>
  );
}
