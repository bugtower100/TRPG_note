import type { GameSessionAgendaItem, GameSessionAgendaStatus } from '../../types';

export function currentStep(agenda: GameSessionAgendaItem[]) {
  const active = agenda.findIndex(item => item.status === 'active');
  return active >= 0 ? active : agenda.findIndex(item => item.status === 'pending');
}

export function updateStep(agenda: GameSessionAgendaItem[], index: number, status: Exclude<GameSessionAgendaStatus, 'pending'>) {
  let next = index;
  if (status !== 'active') {
    // A GM can jump ahead, so the last node may still have unfinished predecessors.
    const open = (item: GameSessionAgendaItem) => item.status === 'pending' || item.status === 'active';
    next = agenda.findIndex((item, i) => i > index && open(item));
    if (next < 0) next = agenda.findIndex((item, i) => i < index && open(item));
  }
  return agenda.map((item, i): GameSessionAgendaItem => {
    if (i === index) return { ...item, status };
    if (i === next) return { ...item, status: 'active' };
    if (item.status === 'active') return { ...item, status: 'pending' };
    return item;
  });
}
