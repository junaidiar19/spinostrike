import React from 'react'
import { Keyboard } from 'lucide-react'
import { Modal } from '../components/Modal'

interface Props {
  onClose: () => void
}

const GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: 'GERAK',
    items: [
      ['W A S D / Panah', 'Bergerak'],
      ['Space', 'Lompat (tahan dekat dinding bangunan = panjat)'],
      ['Ctrl / C', 'Jongkok'],
      ['Shift', 'Sprint']
    ]
  },
  {
    title: 'SENJATA',
    items: [
      ['Klik Kiri / F / J', 'Tembak'],
      ['Klik Kanan / K', 'Bidik / Scope'],
      ['R', 'Reload'],
      ['T', 'Isi ulang semua amunisi'],
      ['Q', 'Ganti cepat ke senjata terakhir'],
      ['1 – 8', 'AK-47, M4A1, AWP, SSG-08, Deagle, Knife, Minigun, Bazooka'],
      ['Scroll Mouse', 'Ganti senjata']
    ]
  },
  {
    title: 'KENDARAAN & PASUKAN',
    items: [
      ['E', 'Naik / turun Battle Tank'],
      ['B', 'Aktif / nonaktif 4 Bodyguard Bazooka (offline)']
    ]
  },
  {
    title: 'SISTEM',
    items: [
      ['Tab (tahan)', 'Papan skor'],
      ['Esc', 'Jeda permainan (Match Paused)']
    ]
  }
]

export const ShortcutsModal: React.FC<Props> = ({ onClose }) => (
  <Modal title="PAPAN SHORTCUT KEYBOARD" icon={Keyboard} onClose={onClose} dialogClassName="modal-dialog-scroll">
    <div style={{ padding: '8px 20px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {GROUPS.map((g) => (
        <div key={g.title}>
          <div style={{ color: '#fde047', fontWeight: 700, letterSpacing: 2, fontSize: 12, marginBottom: 6 }}>
            {g.title}
          </div>
          {g.items.map(([key, desc]) => (
            <div
              key={key}
              style={{ display: 'flex', gap: 12, padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.08)', fontSize: 13 }}
            >
              <kbd
                style={{ minWidth: 150, fontFamily: 'monospace', color: '#fff', background: 'rgba(255,255,255,0.1)', padding: '2px 8px', borderRadius: 4 }}
              >
                {key}
              </kbd>
              <span style={{ opacity: 0.85 }}>{desc}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  </Modal>
)
