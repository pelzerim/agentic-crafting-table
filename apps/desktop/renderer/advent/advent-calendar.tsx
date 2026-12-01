import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { adventCalendar, adventDoorGrid, adventDoorNote, closedDoorsLine, openDoor, setGiftSwitchedOn } from '../../../../packages/core/advent/advent.ts';
import type { AdventDoor, AdventRailSlot } from '../../../../packages/core/advent/advent.ts';
import type { AppSettings } from '../../../../packages/core/settings.ts';
import { ItemIcon } from '../icons.tsx';
import { Button } from '../ui/button.tsx';
import { Chip } from '../ui/chip.tsx';
import { FloatingPanel } from '../ui/floating-panel.tsx';
import { SHEET_ORIGIN } from '../rail-panel.tsx';
import { PRESENT_LID, PRESENT_PALETTE, presentBox, spritePaths } from './advent-sprites.ts';
import { adventNow } from './advent-now.ts';
import { updateAdvent } from './advent-write.ts';
import { doorsOpenedWith, presentLid } from './advent-rules.ts';
import { ADVENT_GIFT_MODULES, hasAdventStart } from './advent-gifts.tsx';

type Advent = AppSettings['advent'];
const SHEET_WIDTH = 320;

function Sprite({ rows, className }: { rows: readonly string[]; className: string }) {
  return <svg className={className} viewBox={`0 0 ${rows[0].length} ${rows.length}`} width={rows[0].length} height={rows.length} shapeRendering="crispEdges" aria-hidden="true">
    {spritePaths(rows, PRESENT_PALETTE).map(path => <path key={path.token} d={path.d} style={{ fill: `var(${path.token})` }} />)}
  </svg>;
}
/** The 16×16 present at 1 px a pixel, the size of a slot's icon (ADVENT-C1): the lid over the box with the latest closed door's
 * number, or none once every available door is open. The lid is up while the calendar sheet shows. */
function Present({ day, lid }: { day?: number; lid: 'open' | 'closed' }) {
  return <span className="advent-present" data-lid={lid}><Sprite rows={PRESENT_LID} className="advent-present-lid" /><Sprite rows={presentBox(day)} className="advent-present-box" /></span>;
}

/** The Advent calendar's slot at the end of the tool rail (ADVENT-C1 … C3): the present with the latest closed door's number
 * and a count of the earlier doors still closed. A click opens that door and shows the calendar sheet beside the slot, a click
 * while the sheet shows closes it; the lid is up while the sheet shows. Doors are opened and gifts switched through the
 * settings write path. */
export function AdventCalendar({ advent, slot, at, sheetRequest, onError, openSettings, startGift, opened }: {
  advent: Advent; slot: AdventRailSlot; at: { x: number; y: number }; sheetRequest: number; onError(message: string): void; openSettings(): void; startGift(id: string): void; opened(ids: string[]): void;
}) {
  const now = adventNow(), calendar = now && adventCalendar(advent, now);
  const [sheet, setSheet] = useState<string>(), gift = useRef<HTMLButtonElement>(null);
  const write = (change: (saved: Advent) => Advent) => { void updateAdvent(window.craftingTable, change).catch(error => onError(error.message)); };
  useEffect(() => { if (sheetRequest && calendar) setSheet(calendar.shownDoor?.id ?? calendar.doors.at(-1)?.id); }, [sheetRequest]);
  if (!calendar || !now) return null;
  const shown = calendar.shownDoor, year = calendar.year;
  const clickPresent = () => {
    if (sheet) { setSheet(undefined); return; }
    const target = shown?.id ?? calendar.doors.at(-1)?.id;
    if (!target) return;
    if (shown) openWith(shown.id);
    setSheet(target);
  };
  /** Opens a door, and the doors it opens with, then runs what each does once opened. */
  const openWith = (id: string) => {
    const doors = doorsOpenedWith(id, ADVENT_GIFT_MODULES);
    write(saved => doors.reduce((next, door) => openDoor(next, year, door), saved));
    opened(doors.filter(door => door === id || !calendar.doors.some(other => other.id === door && other.opened)));
  };
  const select = (id: string) => {
    if (calendar.doors.some(door => door.id === id && !door.opened)) openWith(id);
    setSheet(id);
  };
  const host = gift.current?.closest<HTMLElement>('.live-workspace');
  return <div className="rail-panel rail-seasonal advent-rail-slot" data-open={Boolean(sheet)} style={{ left: at.x, top: at.y }}>
    <button ref={gift} type="button" className="rail-panel-toggle advent-gift" aria-label={slot.label} title={slot.label} aria-expanded={Boolean(sheet)} onClick={clickPresent}>
      <Present day={slot.day} lid={presentLid(Boolean(sheet))} />
      {slot.earlierClosed > 0 && <span className="rail-seasonal-count" aria-hidden="true">{slot.earlierClosed}</span>}
    </button>
    {sheet && host && createPortal(<AdventSheet advent={advent} now={now} selected={sheet} select={select} close={() => setSheet(undefined)} write={write} openSettings={openSettings}
      at={{ x: SHEET_ORIGIN.x, y: at.y }} startGift={id => { setSheet(undefined); startGift(id); }} />, host)}
  </div>;
}

/** The calendar sheet (ADVENT-C3): the 24 doors eight to a row, the selected door's gift, and the earlier doors still closed. */
function AdventSheet({ advent, now, selected, select, at, close, write, openSettings, startGift }: {
  advent: Advent; now: Date; selected: string; select(id: string): void; at: { x: number; y: number }; close(): void;
  write(change: (saved: Advent) => Advent): void; openSettings(): void; startGift(id: string): void;
}) {
  const grid = adventDoorGrid(advent, now) ?? [], door = grid.find(candidate => candidate.id === selected), closed = grid.filter(candidate => candidate.state === 'closed');
  return <FloatingPanel className="advent-sheet" label="Advent Calendar" closeLabel="Close Advent Calendar" close={close} at={at} style={{ width: SHEET_WIDTH }} returnTo={() => document.querySelector<HTMLElement>('.advent-gift')}
    title={<span className="advent-sheet-title"><ItemIcon icon="gift" />Advent Calendar</span>}>
    <div className="advent-doors" role="group" aria-label="Doors">
      {grid.map(cell => <button key={cell.id} type="button" className="advent-door" data-state={cell.state} aria-current={cell.id === selected || undefined} disabled={cell.state === 'later'}
        aria-label={cell.state === 'later' ? `Day ${cell.day}, opens on ${cell.day} December` : cell.state === 'closed' ? `Day ${cell.day}, closed` : `Day ${cell.day}, ${cell.title}`}
        onClick={() => select(cell.id)}>{cell.state === 'later' ? <ItemIcon icon="lock" size={8} /> : cell.day}</button>)}
    </div>
    {door && (door.state === 'opened' || door.state === 'today') && <GiftDetail door={door} on={!advent.switchedOff.includes(door.id)}
      turn={on => write(saved => setGiftSwitchedOn(saved, door.id, on))} openSettings={openSettings} start={() => startGift(door.id)} later={close} />}
    {closed.length > 0 && <p className="advent-closed-note"><ItemIcon icon="gift" size={8} /><span>{closedDoorsLine(closed.map(cell => cell.day))}</span>
      <Button variant="quiet" size="sm" onClick={() => select(closed[0].id)}>Open Day {closed[0].day}</Button></p>}
  </FloatingPanel>;
}

function GiftDetail({ door, on, turn, openSettings, start, later }: { door: AdventDoor; on: boolean; turn(on: boolean): void; openSettings(): void; start(): void; later(): void }) {
  const startable = door.kind === 'activity' && door.ready && hasAdventStart(door.id), Door = door.ready ? ADVENT_GIFT_MODULES[door.id]?.Door : undefined;
  return <section className="advent-gift-detail" aria-label={`Day ${door.day}: ${door.title}`}>
    <h4>Day {door.day} · {door.title}{door.kind === 'appearance' && door.ready && <Chip tone={on ? 'ok' : 'neutral'}>{on ? 'On' : 'Off'}</Chip>}</h4>
    <p>{door.description}</p>
    {!door.ready && <p className="advent-gift-note">{adventDoorNote(door)}</p>}
    {door.ready && door.kind === 'appearance' && <div className="advent-gift-actions">
      <Button size="sm" onClick={() => turn(!on)}>{on ? 'Turn off' : 'Turn on'}</Button><Button size="sm" variant="quiet" onClick={openSettings}>Settings</Button>
    </div>}
    {startable && <div className="advent-gift-actions"><Button size="sm" variant="primary" onClick={start}>Start</Button><Button size="sm" variant="quiet" onClick={later}>Later</Button></div>}
    {Door && <Door close={later} />}
  </section>;
}
