import type { ReactNode } from 'react';
import { useDocumentTitle } from '@/lib/useDocumentTitle';

/** `aside` sits beside the heading. */
type Props = { title: string; heading?: ReactNode; aside?: ReactNode; children: ReactNode };

export function Screen({ title, heading = title, aside, children }: Props) {
  useDocumentTitle(title);

  return (
    <>
      <header className={aside ? 'header with-aside' : 'header'}>
        <h1 tabIndex={-1}>{heading}</h1>
        {aside}
      </header>
      {children}
    </>
  );
}
