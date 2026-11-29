import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ADVENT_DOORS, adventCalendar, adventDoorGrid, adventDoorNote, closedDoorsLine, openDoor, setGiftSwitchedOn } from '../../../../packages/core/advent/advent.ts';
import type { AdventDoor } from '../../../../packages/core/advent/advent.ts';
import type { AppSettings } from '../../../../packages/core/settings.ts';
import { ItemIcon } from '../icons.tsx';
import { Button } from '../ui/button.tsx';
import { Chip } from '../ui/chip.tsx';
import { FloatingPanel } from '../ui/floating-panel.tsx';
import { PRESENT_LID, PRESENT_PALETTE, presentBox, spritePaths } from './advent-sprites.ts';
import { adventNow } from './advent-now.ts';
import { updateAdvent } from './advent-write.ts';
import { doorsOpenedWith, useReducedMotion } from './advent-rules.ts';
import { ADVENT_GIFT_MODULES, hasAdventStart } from './advent-gifts.tsx';

type Advent = AppSettings['advent'];
const LID_MS = 700, SHEET_WIDTH = 320;

function Sprite({ rows, className }: { rows: readonly string[]; className: string }) {
  return <svg className={className} viewBox={`0 0 ${rows[0].length} ${rows.length}`} width={rows[0].length * 2} height={rows.length * 2} shapeRendering="crispEdges" aria-hidden="true">
    {spritePaths(rows, PRESENT_PALETTE).map(path => <path key={path.token} d={path.d} style={{ fill: `var(${path.token})` }} />)}
  </svg>;
}
/** The 16×16 present at 2 px a pixel (ADVENT-C1): the lid over the box with the door's number, or an empty box with its lid
 * tilted once every available door is open. */
function Present({ day, lid }: { day?: number; lid: 'shut' | 'lifting' | 'open' }) {
  return <span className="advent-present" data-lid={lid}><Sprite rows={PRESENT_LID} className="advent-present-lid" /><Sprite rows={presentBox(day)} className="advent-present-box" /></span>;
}

/** The Advent calendar at the top right of the map (ADVENT-C1 … C3): the latest closed door as a present with `+n closed`
 * beside it and Disable Advent Calendar under it; a click lifts the lid, opens the door and shows the calendar sheet on it.
 * Doors are opened and gifts switched through the settings write path. */
export function AdventCalendar({ advent, sheetRequest, onError, onDisabled, openSettings, startGift, opened }: {
  advent: Advent; sheetRequest: number; onError(message: string): void; onDisabled(): void; openSettings(): void; startGift(id: string): void; opened(ids: string[]): void;
}) {
  const now = adventNow(), calendar = now && adventCalendar(advent, now), still = useReducedMotion();
  const [sheet, setSheet] = useState<string>(), [lifting, setLifting] = useState<string>(), gift = useRef<HTMLButtonElement>(null);
  const write = (change: (saved: Advent) => Advent) => { void updateAdvent(window.craftingTable, change).catch(error => onError(error.message)); };
  useEffect(() => { if (sheetRequest && calendar) setSheet(calendar.shownDoor?.id ?? calendar.doors.at(-1)?.id); }, [sheetRequest]);
  useEffect(() => {
    if (!lifting) return;
    const timer = setTimeout(() => { setSheet(lifting); setLifting(undefined); }, still ? 0 : LID_MS);
    return () => clearTimeout(timer);
  }, [lifting]);
  if (!calendar || !now) return null;
  const shown = calendar.shownDoor, earlier = calendar.earlierClosedDoors, year = calendar.year;
  const liftingDay = lifting && ADVENT_DOORS.find(door => door.id === lifting)?.day;
  const clickPresent = () => {
    if (lifting) return;
    if (!shown) { setSheet(old => old ? undefined : calendar.doors.at(-1)?.id); return; }
    openWith(shown.id);
    setLifting(shown.id);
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
  const host = gift.current?.closest<HTMLElement>('.live-workspace'), rect = gift.current?.getBoundingClientRect(), origin = host?.getBoundingClientRect();
  return <div className="advent-calendar">
    <div className="advent-calendar-bar">
      {earlier.length > 0 && <Chip className="advent-closed-chip">+{earlier.length} closed</Chip>}
      <button ref={gift} type="button" className="advent-gift" aria-expanded={Boolean(sheet)} onClick={clickPresent}
        aria-label={shown ? `Advent Calendar, day ${shown.day}${earlier.length ? `, ${earlier.length} earlier ${earlier.length === 1 ? 'door' : 'doors'} closed` : ''}` : 'Open the Advent Calendar'}>
        <Present day={liftingDay || shown?.day} lid={lifting ? 'lifting' : shown ? 'shut' : 'open'} />
      </button>
    </div>
    <button type="button" className="advent-disable" onClick={() => { setSheet(undefined); write(saved => ({ ...saved, enabled: false })); onDisabled(); }}>Disable Advent Calendar</button>
    {sheet && host && rect && origin && createPortal(<AdventSheet advent={advent} now={now} selected={sheet} select={select} close={() => setSheet(undefined)} write={write} openSettings={openSettings}
      at={{ x: Math.max(8, Math.round(rect.right - origin.left - SHEET_WIDTH)), y: Math.round(rect.bottom - origin.top + 34) }}
      startGift={id => { setSheet(undefined); startGift(id); }} />, host)}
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
