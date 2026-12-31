import type { ParticipantType, MessageOp } from '@visimer/core'
import { PARTICIPANT_TYPES, MESSAGE_OPS, sequence as engine } from '@visimer/core/diagrams/sequence'
import type { PopoverPanelItem } from '../popover'
import { ICONS } from '../icons'
import { correlateSequence } from '../correlate'
import type { CanvasDiagram, DiagramActions } from '../diagram'

const actions: DiagramActions = (view, id, rename, del) => {
  const { sequence } = view.editor.result
  if (sequence && id.startsWith('participant:')) {
    const p = sequence.participantById.get(id.slice(12))
    if (!p) return []
    const glyphs: Record<ParticipantType, string> = {
      participant: '▭',
      actor: '웃',
      boundary: '⊢○',
      control: '◉',
      entity: '◯',
      database: '⛁',
      collections: '⧉',
      queue: '▤',
    }
    return [
      {
        icon: ICONS.user,
        title: 'Participant type',
        panel: {
          title: 'Participant type',
          items: PARTICIPANT_TYPES.map((pt): PopoverPanelItem => ({
            glyph: glyphs[pt],
            title: pt,
            selected: p.ptype === pt,
            onClick: () => view.dispatch({ type: 'seq.setParticipantType', id: p.id, ptype: pt }),
          })),
        },
      },
      { icon: ICONS.pencil, title: 'Rename', onClick: () => view.editLabel() },
      del,
    ]
  }

  if (sequence && id.startsWith('event:')) {
    const ev = sequence.events.find((e) => e.entityId === id)
    if (!ev) return []
    if (ev.kind === 'message') {
      const glyphs: Record<MessageOp, string> = {
        '->': '——',
        '->>': '—▶',
        '-->': '⋯⋯',
        '-->>': '⋯▶',
        '-x': '—✕',
        '--x': '⋯✕',
        '-)': '—⟩',
        '--)': '⋯⟩',
      }
      return [
        {
          icon: ICONS.arrowRight,
          title: 'Message type',
          panel: {
            title: 'Message type',
            items: MESSAGE_OPS.map((m): PopoverPanelItem => ({
              glyph: glyphs[m.op],
              title: m.label,
              selected: ev.stmt.op === m.op,
              onClick: () => view.dispatch({ type: 'seq.setMessageOp', eventId: id, op: m.op }),
            })),
          },
        },
        {
          icon: ICONS.arrowLeftRight,
          title: 'Reverse direction',
          onClick: () => {
            view.dispatch({ type: 'seq.reverseMessage', eventId: id }, 'reverse this activation message')
          },
        },
        {
          icon: ICONS.group,
          title: 'Wrap in fragment',
          panel: {
            title: 'Fragment',
            items: (['loop', 'alt', 'opt', 'par', 'critical', 'break', 'rect'] as const).map((kind) => ({
              glyph: kind,
              title: `Wrap in ${kind}`,
              onClick: () => view.dispatch({ type: 'seq.wrapInFragment', eventId: id, kind }),
            })),
          },
        },
        rename,
        del,
      ]
    }
    return [rename, del]
  }
  return []
}

export const sequence: CanvasDiagram = {
  engine,
  actions,
  events: correlateSequence,
}
