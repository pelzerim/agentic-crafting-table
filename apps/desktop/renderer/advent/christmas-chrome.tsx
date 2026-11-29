import { useAdventGift } from './advent-gifts.tsx';
import { GarlandStrip, GarlandTile } from './advent-garland.tsx';

/** Day 9, Christmas rail and toolbar: a fir garland draped across the top of the tool rail, above its first slot, and along
 * the lower edge of an open item's frame bar, in the bar's bottom padding. Static, no pointer, no layout. It is the app's chrome, not
 * the map's, so it shows whenever it is in effect: while an item is open and on the Undermap too; it goes where the rail goes. */
const useChrome = () => useAdventGift('christmas-chrome').inEffect;

export function RailGarland() {
  return useChrome() ? <GarlandTile className="advent-rail-garland" width={56} seed="rail" /> : null;
}

export function FrameGarland() {
  return useChrome() ? <span className="advent-frame-garland" aria-hidden="true"><GarlandStrip tile={136} seed="frame" /></span> : null;
}
