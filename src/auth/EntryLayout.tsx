import type { ReactNode } from 'react';
import { useDocumentTitle } from '@/lib/useDocumentTitle';

// Positions of the coloured tiles in each 9x9 block, as in the mockup.
const SEALED = [4, 11, 24, 37, 16, 29];
const STRONG = [2, 13, 20, 34, 43, 7];
const TILES = Array.from({ length: 81 }, (_, i) => (SEALED.includes(i) ? 'sealed' : STRONG.includes(i) ? 'strong' : ''));
// Wide screens repeat the block, so the tiles never stretch.
const BLOCKS = [0, 1, 2, 3, 4];

type Props = { documentTitle: string; title: string; children: ReactNode };

/** The frame shared by the screens shown before entering the app. */
export function EntryLayout({ documentTitle, title, children }: Props) {
  useDocumentTitle(documentTitle);

  return (
    <main className="entry">
      <div className="backdrop" aria-hidden="true">
        {BLOCKS.map((block) => (
          <div key={block} className="tiles">
            {TILES.map((tone, i) => (
              <i key={i} className={tone} />
            ))}
          </div>
        ))}
      </div>
      <div className="entry-body">
        <div className="logo" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}
