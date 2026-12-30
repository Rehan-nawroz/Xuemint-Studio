import type { ReactNode } from 'react';
import { LegalFooterLinks } from '../components/LegalFooterLinks.js';

export function StatusBar({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <footer className="statusbar">
      <div className="statusbar__group">{left}</div>
      <span className="statusbar__spacer" />
      {right === undefined ? null : <div className="statusbar__group statusbar__group--right">{right}</div>}
      <LegalFooterLinks />
    </footer>
  );
}
