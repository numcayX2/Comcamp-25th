import { ExternalLink } from 'lucide-react';
import { facebookHref } from '../../lib/facebook-profile';
import { FOCUS, INK, INK_3 } from '../admin-ui';

/**
 * Staff-only Facebook profile (migration 000023) in /admin. The stored link becomes an <a> only
 * after facebookHref re-validates it, so nothing but an https://www.facebook.com/ profile is ever
 * clickable; it opens in a new tab without an opener or referrer. Renders nothing when empty.
 */
export function FacebookProfileLink({ url, name }: { url?: string | null; name?: string | null }) {
  const href = facebookHref(url);
  const label = name?.trim() ?? '';
  const raw = url?.trim() ?? '';
  if (!href && !raw && !label) return null;
  const short = href ? href.replace(/^https:\/\/www\./, '') : '';
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-x-2">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={`inline-flex min-w-0 items-center gap-1.5 rounded-full underline underline-offset-4 ${FOCUS}`}
          style={{ color: INK }}
        >
          <span className="sr-only">Facebook </span>
          <span className="min-w-0 break-all">{label || short}</span>
          <ExternalLink aria-hidden="true" size={14} strokeWidth={1.5} className="shrink-0" style={{ color: INK_3 }} />
          <span className="sr-only"> (เปิดในแท็บใหม่)</span>
        </a>
      ) : (
        <span className="min-w-0 break-all" style={{ color: INK }}>
          {label || raw}
        </span>
      )}
      {href && label && (
        <span className="min-w-0 break-all text-xs" style={{ color: INK_3 }}>
          {short}
        </span>
      )}
    </span>
  );
}
