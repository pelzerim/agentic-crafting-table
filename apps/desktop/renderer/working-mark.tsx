import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { BoxPose } from '../../../src/resource-plugins/items/remote-box/card.ts';
import { ANIMALS, BACK, CLOUDLET, CLOUDLET_ROOM, DASHED_POST, EYES, GROWN, PACK, TRASH_CAN, animalRows, boxAnimalRows, cloudletDashes, FENCE, FLOWER, FRONT, GATE, GRAZE_ROOM, LYING, POST, SHEEP, SHORN, TUFTS, WOOL, ZED, ZED_ROOM, biteRows, COFFEE_SPILL, coffeeReachMs, coffeeRunDelay, coffeeStainFrames, grazeSteps, isBoxPose, leadPose, markLabel, meadow, millRows, pixelMask, sheepRows, tallGrass, thinTufts, workingVariant } from './grazing.ts';
import type { LeadPose, MarkState, WorkingAnimal, WorkingVariant } from './grazing.ts';
import { COFFEE_RUN_MS } from '../../../packages/core/agent-coffee.ts';

const [tallStalks, tallTips] = tallGrass(), coffeeStain = coffeeStainFrames().flat();
/** A tile that repeats sideways is filtered as if it also repeated downwards: a spare empty row below the edge keeps its last row from bleeding into its first. */
const tile = (rows: readonly string[]) => [...rows, '.'.repeat(rows[0].length)];
/** A three-tone animal's sprites as three masks each: the whole silhouette for its body, then its dark and its light
 * pixels, drawn over the body. Named `--working-<animal>-<sprite>`, `-dark` and `-light`. */
function layeredMasks(animal: WorkingAnimal) {
  const sprites = ANIMALS[animal], named: [string, readonly string[]][] = [['walk', animalRows(animal)], ['kit', animalRows(animal, true)], ['stand', sprites.walk[0]], ['front', sprites.front], ['back', sprites.back], ['lying', sprites.lying], ['odd', sprites.odd]];
  return Object.fromEntries(named.flatMap(([name, rows]) => [[`--working-${animal}-${name}`, pixelMask(rows)], [`--working-${animal}-${name}-dark`, pixelMask(rows, 'D')], [`--working-${animal}-${name}-light`, pixelMask(rows, 'L')]]));
}
/** The pixels a blink changes, in the tone they change to. */
const blinked = (open: readonly string[], shut: readonly string[]) => shut.map((row, y) => [...row].map((cell, x) => cell === open[y][x] ? '.' : cell).join(''));
const layered = (Object.keys(ANIMALS) as WorkingAnimal[]).filter(animal => ANIMALS[animal].tones === 3);
/** Set once on the map: every sprite and tile the stylesheet draws the mark from, as mask images. */
export const workingMarkStyle = {
  '--working-tufts': pixelMask(tile(TUFTS)), '--working-bite': pixelMask(biteRows()), '--working-sheep': pixelMask(sheepRows()), '--working-lying': pixelMask(LYING), '--working-zed': pixelMask(ZED),
  '--working-stand': pixelMask(SHEEP[0]), '--working-stand-head': pixelMask(SHEEP[0], 'H'), '--working-front': pixelMask(FRONT), '--working-front-head': pixelMask(FRONT, 'H'), '--working-eyes': pixelMask(EYES),
  '--working-back': pixelMask(BACK), '--working-back-head': pixelMask(BACK, 'H'), '--working-gate': pixelMask(GATE), '--working-mill': pixelMask(millRows()),
  '--working-tall': pixelMask(tile(tallStalks)), '--working-tall-tips': pixelMask(tile(tallTips)),
  '--working-shorn': pixelMask(SHORN), '--working-wool': pixelMask(WOOL), '--working-fence': pixelMask(FENCE), '--working-flower': pixelMask(FLOWER[1]), '--working-bloom': pixelMask(FLOWER.flat()),
  '--working-can': pixelMask(TRASH_CAN), '--working-coffee-stain': pixelMask(coffeeStain, 'C'), '--working-coffee-stain-edge': pixelMask(coffeeStain, 'E'),
  ...Object.assign({}, ...layered.map(animal => ({ ...layeredMasks(animal), [`--working-${animal}-bite`]: pixelMask(biteRows(animal)), [`--working-${animal}-blink`]: pixelMask(blinked(ANIMALS[animal].front, ANIMALS[animal].blink ?? ANIMALS[animal].front)) }))),
} as CSSProperties;

const animals = Object.keys(ANIMALS) as WorkingAnimal[];
/** The masks a box's waits are drawn from (BOX-MAP-08): each animal's frames as a whole silhouette, its second tone (the
 * sheep's head, the raccoon's band) and its third (the raccoon's pale ears and muzzle), and the props. */
export const boxWaitStyle = {
  ...Object.fromEntries(animals.flatMap(animal => { const rows = boxAnimalRows(animal), second = ANIMALS[animal].tones === 3 ? 'D' : 'H';
    return [[`--box-${animal}-strip`, pixelMask(rows)], [`--box-${animal}-strip-dark`, pixelMask(rows, second)], [`--box-${animal}-strip-light`, pixelMask(rows, 'L')]]; })),
  '--box-thin': pixelMask(tile(thinTufts())), '--box-cloudlet': pixelMask(CLOUDLET), '--box-dashes': pixelMask(cloudletDashes().flat()),
  '--box-pack-bundle': pixelMask(PACK, 'B'), '--box-pack-strap': pixelMask(PACK, 'C'), '--box-grown': pixelMask(GROWN), '--box-post': pixelMask(POST), '--box-dashed-post': pixelMask(DASHED_POST),
} as CSSProperties;

/** What the animals on a card wear, from an extension such as a seasonal gift: `paddock` draws over each paddock's animal
 * and `mark` names it on the mark for the stylesheet. */
export type MarkWear = { mark?: string; paddock(animal: { animal: WorkingAnimal; kits: boolean; index: number; itemId: string; pose: LeadPose | undefined }): ReactNode };
/** Which animal works on the map's cards (Settings → Map → Working animal), whether a raccoon's helpers are kits, and what
 * they wear. */
export const WorkingAnimalContext = createContext<{ animal: WorkingAnimal; kits: boolean; wear?: MarkWear; boxWaits: boolean }>({ animal: 'sheep', kits: true, boxWaits: true });

/** A box's wait drawn as the stylesheet animates it: on a card's edge at 2 px a pixel, or in the opened agent's strip at 3.
 * `i` holds the grass and the animal's silhouette, `s` its other tones, `u` the thinned grass and a prop, `em` a second
 * prop. Keyed by its pose and finished steps where it is used, so a finished step starts the creep of the next. */
export function BoxWaitScene({ pose, done = 0, total = 1, rain }: { pose: BoxPose; done?: number; total?: number; rain?: boolean }) {
  const { animal } = useContext(WorkingAnimalContext);
  return <b className="box-wait" data-wait={pose} data-animal={animal} data-rain={rain || undefined} style={{ '--box-done': done, '--box-total': total } as CSSProperties}>
    <i /><s /><u /><em /></b>;
}

/** How much of the card is free between its content and the inside of its bottom edge: zooming out tightens a card until a title or summary line reaches the sheep's band. */
function freeAboveEdge(card: HTMLElement) {
  let bottom = 0;
  for (const part of card.querySelectorAll<HTMLElement>(':scope > :is(.card-pips,.card-summary,.map-size-fields,.item-indicators),:scope > .card-heading > *')) bottom = Math.max(bottom, part.offsetTop + part.offsetHeight || 0);
  return card.clientHeight - bottom;
}

/** How long a moment plays; one older than this when the card renders is not played. */
const MOMENT_MS = 2_000;

/** The mark on a card's bottom edge (VIS-03): tufts and the item's sheep in the pose its state calls for, one more
 * grazing sheep per busy helper, each in its own paddock (an `i`; the first is the item's own and holds a `u` for
 * what its pose adds, left out while it simply grazes), and what stands at the right end (`b`). A three-tone animal
 * such as the raccoon also has an `s` in each paddock that holds its dark and light pixels. A card with no room keeps the tufts and a glint. The
 * mark is a child of the card, so it takes the card's colours and scale. A far-zoom icon gets a still stripe beside
 * it instead, solid once the icon is under 16px. */
export function WorkingMark({ width, height, tiny, icon, solid, state, moment, itemId = '' }: { width: number; height: number; tiny?: boolean; icon?: boolean; solid?: boolean; state: MarkState; moment?: { kind: string; at: number; along?: number }; itemId?: string }) {
  const mark = useRef<HTMLSpanElement>(null), played = useRef<{ at: number; take: 'a' | 'b'; delay: number }>(undefined), run = useRef<{ at: number; timers: ReturnType<typeof setTimeout>[] }>(undefined);
  const stopRun = () => { run.current?.timers.forEach(clearTimeout); run.current = undefined; if (mark.current) delete mark.current.dataset.run; };
  useEffect(() => stopRun, []);
  const { animal, kits, wear } = useContext(WorkingAnimalContext), layers = ANIMALS[animal].tones === 3;
  const sized = workingVariant({ width, height, tiny, icon }), pose = leadPose(state), label = markLabel(state), waits = isBoxPose(pose) ? state.box : undefined;
  // Flowers and the pen belong to a session that still lives: an ended one has neither.
  const field = meadow(width, { helpers: state.working ? state.helpers : 0, flowers: pose === 'ended' ? 0 : state.tasks?.done, pen: Boolean(state.pen) && pose !== 'ended' && pose !== 'mill', animal, kits });
  // The card's layout has the last word, read when the card renders and written straight to the mark:
  // state here would render every working card twice.
  useLayoutEffect(() => {
    const card = mark.current?.parentElement;
    if (sized === 'icon' || !card) return;
    const free = freeAboveEdge(card), variant: WorkingVariant = sized === 'graze' && free < GRAZE_ROOM ? 'glint' : sized, { style, dataset } = mark.current!;
    dataset.variant = variant;
    if (free < ZED_ROOM) dataset.snug = ''; else delete dataset.snug;
    if (free < CLOUDLET_ROOM) dataset.cramped = ''; else delete dataset.cramped;
    // A moment is a CSS animation that starts when it happened, so one that is over when the card first renders is
    // never seen. Each new one takes the other of two identical animation names, which is what makes it play again.
    if (moment && state.working && played.current?.at !== moment.at) played.current = { at: moment.at, take: played.current?.take === 'a' ? 'b' : 'a', delay: moment.at - Date.now() };
    const playing = Boolean(moment && state.working && played.current && played.current.delay > -MOMENT_MS);
    if (playing) { dataset.moment = moment!.kind; dataset.take = played.current!.take; style.setProperty('--moment-delay', `${played.current!.delay}ms`); }
    else { delete dataset.moment; delete dataset.take; }
    // A coffee (AGENT-COFFEE-01) lands where it was poured; the item's own animal runs from when the grass brings it there.
    if (playing && moment!.kind === 'coffee' && variant === 'graze' && pose === 'graze') {
      const at = Math.round(((moment!.along ?? .5) * card.clientWidth - mark.current!.offsetLeft) / 2) * 2;
      style.setProperty('--coffee-at', `${at}px`); style.setProperty('--coffee-spill-steps', String(Math.ceil(mark.current!.clientWidth / COFFEE_SPILL.pixelsPerTick)));
      const paddock = mark.current!.querySelector<HTMLElement>(':scope > i');
      if (paddock && run.current?.at !== moment!.at) {
        stopRun();
        const walked = parseFloat(getComputedStyle(paddock).getPropertyValue('--graze-x')) || 0, reach = moment!.at + coffeeReachMs(walked + ANIMALS[animal].width - at), end = moment!.at + COFFEE_RUN_MS;
        const start = () => {
          const walk = paddock.getAnimations().find(animation => (animation as CSSAnimation).animationName === 'graze-walk');
          const walkedMs = walk ? Number(walk.currentTime ?? 0) - Number(walk.effect?.getTiming().delay ?? 0) : 0;
          paddock.style.setProperty('--graze-run-delay', `${coffeeRunDelay(walkedMs)}ms`);
          if (mark.current) mark.current.dataset.run = '';
        };
        run.current = { at: moment!.at, timers: end > Date.now() ? [setTimeout(start, Math.max(0, reach - Date.now())), setTimeout(stopRun, end - Date.now())] : [] };
      }
    } else stopRun();
  });
  if (sized === 'icon') return <span className="working-mark" role="img" aria-label={label} data-icon data-solid={solid || undefined} />;
  // A box that makes its agent wait draws its own scene on the whole edge, without paddocks.
  if (waits) return <span ref={mark} className="working-mark" role="img" aria-label={label} data-animal={animal} data-pose={pose} data-rest={!state.working || undefined}>
    <BoxWaitScene key={`${waits.pose} ${waits.done ?? 0}`} pose={waits.pose} done={waits.done} total={waits.total} /></span>;
  return <span ref={mark} className="working-mark" role="img" aria-label={label} data-animal={animal} data-kits={kits && ANIMALS[animal].kit ? true : undefined} data-pose={pose} data-rest={!state.working || undefined} data-helpers={state.working && state.helpers || undefined} data-bell={state.bell && pose !== 'ended' || undefined} data-wear={wear?.mark}
    style={{ '--glint-steps': grazeSteps('glint', width), '--flowers': field.flowers, paddingRight: field.flowers * 12 } as CSSProperties}>
    {state.working && moment?.kind === 'coffee' && <b data-prop="coffee"><u /></b>}
    {field.paddocks.map((paddock, index) => <i key={index} data-pen={paddock.pen} data-empty={paddock.empty} style={{ '--graze-paddock': index, '--graze-steps': paddock.steps, '--graze-run': Math.max(1, paddock.steps - 5), '--graze-span': `${paddock.span}px`, '--graze-offset': `${-paddock.offset}px` } as CSSProperties}>
      {paddock.pen && <em />}{layers && !paddock.empty && <s />}{!paddock.empty && wear?.paddock({ animal, kits, index, itemId, pose })}{index === 0 && (pose !== 'graze' || moment?.kind === 'bump' || moment?.kind === 'coffee') && <u />}</i>)}
    {pose === 'mill' && <b data-prop="mill" />}
    {field.flowers > 0 && <b data-prop="flowers" />}
    {state.working && (moment?.kind === 'leave' || moment?.kind === 'enter') && <b data-prop="visitor" />}
    {state.box?.pose === 'growing' && <b data-prop="grown" />}
  </span>;
}
