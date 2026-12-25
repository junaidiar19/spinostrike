import React from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

interface ModalProps {
  title: string
  icon?: LucideIcon
  onClose: () => void
  /** Optional footer content (e.g. action buttons) */
  footer?: React.ReactNode
  /** Extra class for the dialog (e.g. width variants) */
  dialogClassName?: string
  children: React.ReactNode
}

/**
 * Standard modal shell used by every dialog (Map Select, Settings, Shortcuts, ...).
 * Rendered through a portal on document.body so it always stacks above the HUD
 * and the Pause menu, regardless of where it is mounted in the React tree.
 */
export const Modal: React.FC<ModalProps> = ({
  title,
  icon: Icon,
  onClose,
  footer,
  dialogClassName = '',
  children
}) =>
  createPortal(
    <div className="modal-backdrop modal-backdrop-top" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`modal-dialog ${dialogClassName}`.trim()}>
        <div className="modal-header">
          <div className="modal-title-row">
            {Icon && <Icon size={22} className="modal-title-icon" />}
            <h2>{title}</h2>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Tutup">
            <X size={20} />
          </button>
        </div>
        {children}
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body
  )
