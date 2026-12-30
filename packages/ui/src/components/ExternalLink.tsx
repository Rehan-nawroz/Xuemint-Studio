import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { openExternalLink } from '../app/external-links.js';

/** An external anchor that respects the built-in browser preference in the editor. */
export function ExternalLink({
  href,
  onClick,
  children,
  target = '_blank',
  rel = 'noopener noreferrer',
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement>) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>): void {
    onClick?.(event);
    if (event.defaultPrevented || href === undefined || href.startsWith('#')) return;
    event.preventDefault();
    void openExternalLink(href);
  }

  return (
    <a {...rest} href={href} target={target} rel={rel} onClick={handleClick}>
      {children}
    </a>
  );
}
