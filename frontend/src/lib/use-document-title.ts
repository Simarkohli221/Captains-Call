import { useEffect } from 'react';

const PRODUCT = "Captain's Call";

/** Sets the browser tab title for the current page. */
export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · ${PRODUCT}` : `${PRODUCT} — Think like the captain`;
  }, [title]);
}
