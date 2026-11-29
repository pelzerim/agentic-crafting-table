import { adventSeason, adventSettingsSections, adventSettingsSummary, christmasGreetingOn, setChristmasGreeting, setGiftSwitchedOn } from '../../../../packages/core/advent/advent.ts';
import type { AppSettings } from '../../../../packages/core/settings.ts';
import { SettingRow, SettingsPage, SettingsSection, Switch } from '../settings-ui.tsx';
import { ItemIcon } from '../icons.tsx';
import { adventNow } from './advent-now.ts';
import { ADVENT_GIFT_MODULES } from './advent-gifts.tsx';

/** The Settings pages the calendar adds: its own, in season only (ADVENT-C4). */
export const adventSettingsPages = () => adventSettingsSections(adventNow());

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Settings → Advent Calendar (ADVENT-C4), in season only: the calendar's switch; a row per opened appearance gift with its switch and the
 * switches the gift adds; the opened activities; and a count of the doors still closed and still to come, naming no gift. */
export function AdventCalendarSettings({ hidden, advent, change }: { hidden: boolean; advent: AppSettings['advent']; change(advent: AppSettings['advent']): void }) {
  const now = adventNow();
  if (!now || !adventSeason(now)) return null;
  const summary = adventSettingsSummary(advent, now), off = !advent.enabled;
  const counts = [summary.closedCount ? `${plural(summary.closedCount, 'door is', 'doors are')} still closed.` : '',
    summary.toComeCount ? `${plural(summary.toComeCount, 'more door opens', 'more doors open')}${summary.nextDay ? ` from ${summary.nextDay} December` : ''}.` : ''].filter(Boolean).join(' ');
  return <SettingsPage id="Advent Calendar" title="Advent Calendar" description="One door a day from 1 to 24 December, at the top right of the map. Gifts that change how the app looks turn on when you open them." hidden={hidden}>
    <SettingsSection label="Advent Calendar">
      <SettingRow label="Advent Calendar" description="Today’s gift and every opened gift’s effect." meta="On by default">
        <Switch checked={advent.enabled} change={enabled => change({ ...advent, enabled })} />
      </SettingRow>
      <SettingRow label="Christmas greeting" description="A greeting in the middle of the window on 24, 25 and 26 December, once a day." meta="On by default" disabled={off}>
        <Switch checked={christmasGreetingOn(advent)} disabled={off} aria-label="Christmas greeting" change={on => change(setChristmasGreeting(advent, on))} />
      </SettingRow>
    </SettingsSection>
    {(summary.gifts.length > 0 || summary.activityDays.length > 0) && <SettingsSection label="Opened gifts" disabled={off}>
      {summary.gifts.map(({ door, state, switchedOn }) => {
        const Extra = ADVENT_GIFT_MODULES[door.id]?.Settings;
        return <div key={door.id} className="advent-settings-gift">
          <SettingRow label={<><span className="advent-settings-day">DAY {door.day}</span>{door.title}</>} description={door.description} disabled={off} meta={state === 'later' ? 'Arrives in a later build' : undefined}>
            {state === 'switch' && <Switch checked={switchedOn} disabled={off} aria-label={door.title} change={on => change(setGiftSwitchedOn(advent, door.id, on))} />}
          </SettingRow>
          {Extra && state === 'switch' && <Extra advent={advent} change={change} disabled={off || !switchedOn} />}
        </div>;
      })}
      {summary.activityDays.length > 0 && <SettingRow label={<><span className="advent-settings-day">DAY {summary.activityDays.join(' · ')}</span>Activities</>} description="Start them again from their door." disabled={off} />}
    </SettingsSection>}
    {counts && <p className="advent-settings-later"><ItemIcon icon="lock" size={8} /><span>{counts}</span></p>}
  </SettingsPage>;
}
