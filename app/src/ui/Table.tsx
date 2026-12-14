import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Copies the column titles to the cells: on a phone every row is a card and CSS shows the title before its value. */
function labelCells(table: HTMLTableElement) {
  const titles = [...table.querySelectorAll('thead th')].map(th => th.textContent?.trim() ?? '');
  if (!titles.length) return;
  for (const row of table.querySelectorAll('tbody tr, tfoot tr')) {
    let col = 0;
    for (const cell of row.children as Iterable<HTMLTableCellElement> & HTMLCollection) {
      const title = titles[col] ?? '';
      if (cell.getAttribute('data-label') !== title) cell.setAttribute('data-label', title);
      col += cell.colSpan || 1;
    }
  }
}

/** A list that is a table on a wide screen and cards on a phone. It never scrolls sideways. */
export function Table({ children, className = 'list cards' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const table = ref.current!;
    labelCells(table);
    const watch = new MutationObserver(() => labelCells(table));
    watch.observe(table, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, []);
  return <div className="table-wrap"><table className={className} ref={ref}>{children}</table></div>;
}
