// Left and middle of the order screen: groups, search and the items. It is not
// drawn again when the order changes, only when the menu does.
import { memo, useEffect, useMemo, useState, type KeyboardEvent, type RefObject } from 'react';
import { effectivePrice } from '../data/mappers';
import type { MenuData } from '../data/types';
import { moveFocus } from '../lib/arrows';
import { dealText } from '../lib/menuRules';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { useMoney } from '../ui/money';
import { hasMouse } from '../ui/useWide';
import { dealTile, favouriteTiles, itemTile, searchTiles, type Tile } from './posLogic';

const FAVOURITES = '__favourites__';
const DEALS = '__deals__';

const MenuTile = memo(function MenuTile({ tile, menu, onPick }: { tile: Tile; menu: MenuData; onPick: (t: Tile) => void }) {
  const money = useMoney();
  const x = tile.kind === 'item' ? tile.item : tile.deal;
  const img = tile.kind === 'item' ? tile.item.img : '';
  const picture = /^(https:|data:image|\/)/.test(img);
  const about = tile.kind === 'item' ? tile.item.description : dealText(menu, tile.deal, []);
  const price = tile.kind === 'deal' ? money(tile.deal.price)
    : tile.item.variants.length ? `from ${money(Math.min(...tile.item.variants.map(v => v.price)))}` : money(effectivePrice(tile.item));
  return (
    <button type="button" className={`menu-tile ${tile.kind}`} disabled={!x.available} onClick={() => onPick(tile)} dir="auto">
      {picture && <img src={img} alt="" loading="lazy" />}
      <span className="name">{!picture && img && img.length <= 4 && <span aria-hidden="true">{img} </span>}{x.name}</span>
      {about && <span className="about">{about}</span>}
      <span className="price">{x.available ? price : 'Out of stock'}{x.available && x.priceTbd && <span className="badge badge-amber">TBD</span>}</span>
    </button>
  );
});

export const MenuPanel = memo(function MenuPanel({ menu, best, searchBox, onPick }: {
  menu: MenuData; best: string[]; searchBox: RefObject<HTMLInputElement | null>; onPick: (t: Tile) => void;
}) {
  const [chosen, setChosen] = useState('');
  const [search, setSearch] = useState('');
  const favourites = useMemo(() => favouriteTiles(menu, best), [menu, best]);
  const groups = useMemo(() => [
    { key: FAVOURITES, name: '★ Favourites' },
    ...menu.categories.filter(c => c.name !== 'Deals' && menu.items.some(i => i.category === c.name)).map(c => ({ key: c.name, name: c.name })),
    ...(menu.deals.length ? [{ key: DEALS, name: 'Deals' }] : []),
  ], [menu]);
  const tab = groups.some(g => g.key === chosen) ? chosen : favourites.length ? FAVOURITES : groups[1]?.key ?? FAVOURITES;
  const tiles = useMemo(() => {
    if (search.trim()) return searchTiles(menu, search);
    if (tab === FAVOURITES) return favourites;
    return tab === DEALS ? menu.deals.map(dealTile) : menu.items.filter(i => i.category === tab).map(itemTile);
  }, [menu, search, tab, favourites]);

  useEffect(() => { if (hasMouse()) searchBox.current?.focus({ preventScroll: true }); }, [searchBox]);

  const choose = (key: string) => { setChosen(key); setSearch(''); };
  const searchKeys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const first = search.trim() ? tiles.find(t => (t.kind === 'item' ? t.item : t.deal).available) : undefined;
      if (!first) return;
      e.preventDefault(); onPick(first); setSearch('');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      document.querySelector<HTMLElement>('.menu-grid button:not(:disabled)')?.focus();
    } else if (e.key === 'Escape') setSearch('');
  };
  return (
    <>
      <div className="rail" role="tablist" aria-label="Menu groups">
        {groups.map(g => <Button key={g.key} role="tab" aria-selected={!search && tab === g.key} selected={!search && tab === g.key} onClick={() => choose(g.key)}>{g.name}</Button>)}
      </div>
      <section className="menu-pane" aria-label="Menu">
        <div className="search-row">
          <Input type="search" placeholder="Search the menu… (F2)" value={search} ref={searchBox} onChange={e => setSearch(e.target.value)} onKeyDown={searchKeys} aria-label="Search menu" autoComplete="off" />
        </div>
        <div className="menu-grid" key={search ? 'search' : tab} onKeyDown={e => { if (moveFocus(e.currentTarget, e.key)) e.preventDefault(); }}>
          {tiles.map(t => <MenuTile key={t.key} tile={t} menu={menu} onPick={onPick} />)}
          {!tiles.length && (
            <div className="empty stack">
              <p>{search ? `Nothing on the menu is called “${search}”. — Is naam ki koi cheez nahi mili.`
                : 'No favourites yet. A manager marks them with ★ on the Menu screen. — Abhi koi favourite nahi hai.'}</p>
              <Button variant="accent" size="lg" onClick={() => (search ? setSearch('') : choose(groups[1]?.key ?? FAVOURITES))}>{search ? 'Clear the search' : 'Show the menu'}</Button>
            </div>
          )}
        </div>
      </section>
    </>
  );
});
