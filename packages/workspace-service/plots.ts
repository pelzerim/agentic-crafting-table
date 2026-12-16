import { mapBadges } from '../../src/graph/badges.ts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as z from 'zod/v4';
import { canonical } from '../core/control.ts';
import { plotSnap } from '../core/map-undo.ts';
import type { PlotSnap } from '../core/map-undo.ts';
import { nativeSummaryClient, summaryEvidence } from '../session-runtime/activity-summary.ts';
import type { ActivitySummaryClient } from '../../src/agents/activity-summary.ts';
import { AGENT_TITLE_MODEL } from '../../src/agents/agent-title.ts';
import { buildPlotNameRequest, normalizePlotName } from '../../src/agents/plot-name.ts';
import type { WorkspaceControl, WorkspaceState } from '../core/control.ts';
import type { SqliteStore } from './sqlite-store.ts';
import { itemFootprint } from '../../src/graph/footprints.ts';
import { HEX_COLOR_PATTERN, isHexColor } from '../../src/graph/colors.ts';
import { PLOT_COLORS, PLOT_SAME, assignPlotColors, detectPlots, isPlotColor, jaccard, plotFallbackName } from '../../src/graph/plots.ts';
import type { PlotBox, PlotSnapshot } from '../../src/graph/plots.ts';

const lockPins = (record: { lockPinnedIds: string[] }) => record.lockPinnedIds.length ? { lockPinnedIds: [...record.lockPinnedIds].sort() } : {};
const plotId = z.string().min(1).max(200), memberIds = z.array(z.string().min(1).max(200)).min(1).max(500);
/** A person's plot changes from the map; agents are refused before reaching them. `pin` pins items into a plot of the
 * project, `create` makes a new plot of them, `unpin` hands them back to detection. `lock` keeps a plot to its members,
 * `merge` hands a plot's members to another plot of the project, `move` gives a plot (or all of them) to another project. */
export const plotRequestSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('pin'), plotId, memberIds }),
  z.object({ operation: z.literal('create'), memberIds }),
  z.object({ operation: z.literal('unpin'), memberIds }),
  z.object({ operation: z.literal('rename'), plotId, name: z.string().max(200).transform(name => name.trim().replace(/\s+/g, ' ')).pipe(z.string().max(48).regex(/^[^\x00-\x1f\x7f<>`]*$/)) }),
  z.object({ operation: z.literal('hide'), plotId, hidden: z.boolean() }),
  z.object({ operation: z.literal('project'), shown: z.boolean() }),
  z.object({ operation: z.literal('auto'), plotId }),
  z.object({ operation: z.literal('color'), plotId, color: z.enum(PLOT_COLORS).or(z.string().regex(HEX_COLOR_PATTERN).transform(color => color.toLowerCase())).nullable() }),
  z.object({ operation: z.literal('seen'), plotIds: z.array(plotId).max(60) }),
  z.object({ operation: z.literal('lock'), plotId, locked: z.boolean() }),
  z.object({ operation: z.literal('merge'), plotId, into: plotId }),
  z.object({ operation: z.literal('move'), plotId, projectId: plotId }),
]);
/** A plot is named once its membership has settled, and at most this often. */
export const PLOT_NAME_DEBOUNCE_MS = 30_000, PLOT_NAME_INTERVAL_MS = 10 * 60_000;
export interface PlotNamingOptions { clock?: () => number; client?: ActivitySummaryClient | null; directory?: string; changed?: () => Promise<void>; allowed?: () => boolean; timeoutMs?: number }

/** Detects plots on each committed revision (MAP-24) and keeps their identity and
 * names in SQLite. Never runs for drag previews: only saved layout reaches it. Names
 * come from the tool-free title helper, lazily for plots the map has shown. */
export class Plots {
  private store: SqliteStore;
  private control: WorkspaceControl;
  private clock: () => number;
  readonly client: ActivitySummaryClient;
  private changed: () => Promise<void>;
  private allowed: () => boolean;
  private timeoutMs: number;
  private last?: { key: string; value: PlotSnapshot };
  private version = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private polling?: Promise<void>;
  private paused = true;
  private closed = false;
  private pending?: AbortController;
  /** When the map last showed each plot; unseen plots keep their local name. */
  private seen = new Map<string, number>();
  private requested = new Set<string>();
  constructor(store: SqliteStore, control: WorkspaceControl, options: PlotNamingOptions = {}) {
    this.store = store; this.control = control; this.clock = options.clock ?? Date.now;
    this.changed = options.changed ?? (async () => {}); this.allowed = options.allowed ?? (() => true); this.timeoutMs = options.timeoutMs ?? 20_000;
    const unavailable: ActivitySummaryClient = { async complete() { throw new Error('No model configured for this isolated service'); } };
    if (options.client !== undefined || !options.directory) this.client = options.client ?? unavailable;
    else { const cwd = join(options.directory, 'title-workspace'); mkdirSync(cwd, { recursive: true, mode: 0o700 }); this.client = nativeSummaryClient(cwd); }
  }
  start() {
    if (this.closed) return;
    this.paused = false;
    if (!this.timer) this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.tick().finally(() => { if (!this.closed && !this.paused) this.start(); });
    }, 2000);
  }
  tick() {
    this.polling ??= this.poll().catch(() => { /* The local name remains usable. */ }).finally(() => { this.polling = undefined; });
    return this.polling;
  }
  async pause() { this.paused = true; clearTimeout(this.timer); this.timer = undefined; this.pending?.abort(); await this.polling; }
  async close() { this.closed = true; await this.pause(); }
  /** Names, hiding or the project switch changed: the next observe rebuilds its views. */
  invalidate() { this.version++; }
  async run(projectId: string, input: unknown) {
    const request = plotRequestSchema.parse(input);
    const seen = request.operation === 'rename' || request.operation === 'color' || request.operation === 'lock' || request.operation === 'pin' ? await this.control.read() : undefined;
    if (request.operation === 'pin' || request.operation === 'create') {
      const nodes = new Map((await this.control.read()).nodes.map(node => [node.id, node]));
      if (!request.memberIds.every(id => nodes.get(id)?.resourceId && nodes.get(id)!.projectId === projectId)) throw new Error('Some of these items are not in this project.');
    }
    if (request.operation === 'move') {
      const target = (await this.control.read()).nodes.find(node => node.id === request.projectId);
      if (!target || target.resourceId || target.projectId || target.archivedAt) throw new Error('Project not found');
      const ids = this.store.plotRecords().filter(record => record.id === request.plotId && [projectId, target.id].includes(record.projectId)).map(record => record.id);
      if (!ids.length) throw new Error('This plot is not in this project any more.');
      const state = await this.control.read(), snap = () => this.snaps(state).find(plot => plot.id === ids[0]), before = snap();
      this.store.movePlots(ids, target.id); this.invalidate();
      const after = snap();
      return { ok: true, ...before && after && canonical(before) !== canonical(after) ? { receipt: { items: [], links: [], plots: [{ id: ids[0], before, after }] } } : {} };
    } else if (request.operation === 'project') this.store.setPlotsShown(projectId, request.shown);
    else if (request.operation === 'seen') { for (const id of request.plotIds) this.seen.set(id, this.clock()); return { ok: true }; }
    else if (request.operation === 'create') {
      const id = randomUUID();
      this.store.createPinnedPlot(id, projectId, request.memberIds, this.clock()); this.invalidate();
      return { ok: true, plotId: id };
    } else if (request.operation === 'unpin') this.store.unpinPlotMembers(request.memberIds);
    else {
      const record = this.store.plotRecords().find(record => record.id === request.plotId);
      if (!record || record.projectId !== projectId) throw new Error('This plot is not in this project any more.');
      // A detected plot pinned into for the first time keeps the members it shows; `current` is everyone it shows.
      const shown = (plot: typeof record) => [...plot.active && !plot.pinnedMemberIds.length ? plot.memberIds : [], ...plot.pinnedMemberIds];
      const current = (plot: typeof record) => [...plot.active ? plot.memberIds : [], ...plot.pinnedMemberIds];
      if (request.operation === 'pin') {
        // Pinning takes the items from any other plot, so the receipt covers every plot it changed.
        const before = new Map(this.snaps(seen!).map(snap => [snap.id, snap]));
        this.store.pinPlotMembers(record.id, [...shown(record), ...request.memberIds]); this.invalidate();
        const plots = this.snaps(seen!).flatMap(after => { const was = before.get(after.id); return was && canonical(was) !== canonical(after) ? [{ id: after.id, before: was, after }] : []; });
        return { ok: true, ...plots.length ? { receipt: { items: [], links: [], plots } } : {} };
      }
      else if (request.operation === 'merge') {
        const into = this.store.plotRecords().find(other => other.id === request.into && other.id !== record.id);
        if (!into || into.projectId !== projectId) throw new Error('This plot is not in this project any more.');
        this.store.mergePlot(record.id, into.id, [...shown(into), ...current(record)]);
      }
      else if (request.operation === 'rename' || request.operation === 'color' || request.operation === 'lock') {
        // The receipt is read around the write itself, so undo puts back what this write replaced.
        const snap = () => this.snaps(seen!).find(plot => plot.id === record.id), before = snap();
        if (request.operation === 'rename') this.store.renamePlot(record.id, request.name || undefined, false);
        else if (request.operation === 'lock') this.store.lockPlot(record.id, request.locked, current(record));
        else this.store.choosePlotColor(record.id, request.color ?? undefined);
        this.invalidate();
        const after = snap();
        return { ok: true, ...before && after && canonical(before) !== canonical(after) ? { receipt: { items: [], links: [], plots: [{ id: record.id, before, after }] } } : {} };
      }
      else if (request.operation === 'hide') this.store.hidePlot(record.id, request.hidden);
      else {
        if (!this.store.readSettings().value.summaries.plotNames) throw new Error('Turn on Name plots in Settings → AI features first.');
        this.store.renamePlot(record.id, undefined, false); this.requested.add(record.id); this.seen.set(record.id, this.clock());
      }
    }
    this.invalidate();
    return { ok: true };
  }
  private async poll() {
    if (this.closed || this.paused || !this.allowed()) return;
    const settings = this.store.readSettings().value, policy = settings.summaries;
    if (!policy.plotNames || !settings.mapPlots) return;
    const state = await this.control.read(), view = this.observe(state), now = this.clock();
    const records = new Map(this.store.plotRecords().map(record => [record.id, record]));
    for (const id of this.requested) if (!records.get(id)?.active) this.requested.delete(id);
    const due = view.list.filter(plot => {
      const record = records.get(plot.id)!;
      if (plot.hidden || view.hiddenProjects.includes(plot.projectId) || plot.source === 'user' || !this.seen.has(plot.id)) return false;
      return this.requested.has(plot.id) || now - record.changedAt >= PLOT_NAME_DEBOUNCE_MS;
    }).sort((a, b) => Number(this.requested.has(b.id)) - Number(this.requested.has(a.id)) || this.seen.get(b.id)! - this.seen.get(a.id)!);
    const byId = new Map(state.nodes.map(node => [node.id, node])), resources = new Map(state.resources.map(resource => [resource.id, resource]));
    for (const plot of due) {
      const forced = this.requested.has(plot.id);
      const items = plot.memberIds.flatMap(id => byId.get(id) ?? []).map(node => {
        const plugin = node.resourceId ? this.control.registry.get(resources.get(node.resourceId)?.pluginId ?? '') : undefined;
        const summary = plugin?.activityTitle && node.summary ? summaryEvidence(node.summary).slice(0, 80) : '';
        return { type: plugin?.name ?? 'Item', title: summaryEvidence(node.title).slice(0, 120), ...(summary ? { summary } : {}) };
      });
      const fingerprint = createHash('sha256').update(canonical(['plot-name-v1', AGENT_TITLE_MODEL, plot.memberIds, items.map(item => item.title)])).digest('hex');
      if (!this.store.reservePlotName(plot.id, fingerprint, policy, now, forced ? 0 : PLOT_NAME_INTERVAL_MS)) continue;
      this.requested.delete(plot.id);
      const project = byId.get(plot.projectId)?.title ?? '', sample = { project: summaryEvidence(project).slice(0, 120), ...(plot.source === 'generated' ? { currentName: plot.name } : {}), items };
      const abort = new AbortController(); this.pending = abort;
      const timeout = setTimeout(() => abort.abort(), this.timeoutMs);
      let name: string | undefined;
      try {
        const cancelled = new Promise<never>((_, reject) => abort.signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true }));
        name = normalizePlotName(await Promise.race([this.client.complete(buildPlotNameRequest(sample), abort.signal), cancelled]));
      } catch { /* A failed or uncertain attempt still counts; the local or previous name stays. */ }
      finally { clearTimeout(timeout); if (this.pending === abort) this.pending = undefined; }
      if (!name || name === 'KEEP' || abort.signal.aborted || this.closed || this.paused || !this.store.readSettings().value.summaries.plotNames) return;
      if (this.store.renamePlot(plot.id, name, true, fingerprint)) { this.invalidate(); await this.changed(); }
      return;
    }
  }
  /** Every stored plot with its stored pins, as undo compares them: archived members and plots no longer drawn included. */
  snaps(state: WorkspaceState): PlotSnap[] {
    const records = new Map(this.store.plotRecords().map(record => [record.id, record]));
    // Stored pins, so an archived member keeps its pin through undo.
    const shown = this.observe(state).list.map(plot => { const snap = plotSnap(plot), record = records.get(plot.id); return record ? { ...snap, pinnedMemberIds: [...record.pinnedMemberIds].sort(), ...lockPins(record) } : snap; }), ids = new Set(shown.map(plot => plot.id));
    return [...shown, ...[...records.values()].filter(record => !ids.has(record.id)).map(record => ({ id: record.id, projectId: record.projectId, ...record.name !== undefined ? { name: record.name } : {},
      generated: record.name !== undefined && record.generated, color: record.color ?? '', ...record.chosenColor ? { chosenColor: record.chosenColor } : {}, pinnedMemberIds: [...record.pinnedMemberIds].sort(), locked: record.locked, ...lockPins(record) }))];
  }

  observe(state: WorkspaceState): PlotSnapshot {
    const settings = this.store.readSettings(), key = `${state.revision}:${settings.revision}:${this.version}`;
    if (this.last?.key === key) return this.last.value;
    const byId = new Map(state.nodes.map(node => [node.id, node]));
    const boxes: PlotBox[] = [], badges = mapBadges(state.nodes, state.resources, state.links).attached;
    for (const node of state.nodes) {
      const project = node.projectId ? byId.get(node.projectId) : undefined;
      // A note shown as a badge sits on its items, not on the ground; an item the host keeps hidden is not on the map.
      if (!node.resourceId || node.hiddenAt || badges.has(node.id) || !project || project.resourceId || node.archivedAt || node.belowAt || project.archivedAt || project.belowAt) continue;
      const box = itemFootprint(node, state.resources, this.control.registry, settings.value.itemMapSizes);
      boxes.push({ ...box, projectId: project.id });
    }
    const records = this.store.plotRecords(), pinned = records.filter(record => record.pinnedMemberIds.length);
    const detected = detectPlots(boxes, records.filter(record => record.active), () => randomUUID(), state.links,
      pinned.map(record => ({ plotId: record.id, projectId: record.projectId, memberIds: record.pinnedMemberIds, locked: record.locked })));
    const known = new Set(records.map(record => record.id)), reclaimed = new Set<string>(), claimed = new Set(detected.map(plot => plot.id));
    // A plot whose items moved to another project as a group is the same plot there. A pinned plot keeps its project
    // and identity for its pinned members' return, so detection never reclaims it.
    const dormant = records.filter(record => !record.active && !record.pinnedMemberIds.length);
    const left = records.filter(record => record.active && !claimed.has(record.id) && !record.pinnedMemberIds.length);
    const plots = detected.map(plot => {
      if (known.has(plot.id)) return plot;
      const match = [...dormant.filter(record => record.projectId === plot.projectId), ...left.filter(record => record.projectId !== plot.projectId)].filter(record => !reclaimed.has(record.id))
        .map(record => ({ record, score: jaccard(plot.memberIds, record.memberIds) })).filter(entry => entry.score >= PLOT_SAME)
        .sort((a, b) => b.score - a.score || b.record.changedAt - a.record.changedAt)[0];
      if (!match) return plot;
      reclaimed.add(match.record.id); return { ...plot, id: match.record.id };
    });
    this.store.savePlots(plots, this.clock());
    const saved = new Map(this.store.plotRecords().map(record => [record.id, record]));
    const colorOf = (id: string) => { const record = saved.get(id)!, chosen = isPlotColor(record.chosenColor) || isHexColor(record.chosenColor) ? record.chosenColor : undefined; return { color: isPlotColor(record.color) ? record.color : undefined, ...(chosen ? { chosenColor: chosen } : {}) }; };
    // A reclaimed plot keeps its color unless a plot that stayed shows it now. A custom color holds the plot's own slot.
    const shownSlot = (id: string) => { const { color, chosenColor } = colorOf(id); return isPlotColor(chosenColor) ? chosenColor : color; };
    const kept = plots.filter(plot => !reclaimed.has(plot.id)).map(plot => ({ projectId: plot.projectId, color: shownSlot(plot.id) }));
    const assigned = assignPlotColors(plots.map(plot => {
      const { color, chosenColor } = colorOf(plot.id), clashes = reclaimed.has(plot.id) && !chosenColor && kept.some(other => other.projectId === plot.projectId && other.color === color);
      return { ...plot, ...(color && !clashes ? { color: shownSlot(plot.id) } : {}) };
    }), boxes);
    this.store.colorPlots(assigned);
    const value: PlotSnapshot = { list: plots.map(plot => {
      const record = saved.get(plot.id)!, titles = plot.memberIds.map(id => byId.get(id)?.title ?? ''), { color, chosenColor } = colorOf(plot.id);
      return { id: plot.id, projectId: plot.projectId, memberIds: plot.memberIds, name: record.name ?? plotFallbackName(titles), source: record.name === undefined ? 'local' : record.generated ? 'generated' : 'user', hidden: record.hidden,
        color: assigned.get(plot.id) ?? color!, ...(chosenColor ? { chosenColor } : {}), pinnedMemberIds: record.pinnedMemberIds.filter(id => plot.memberIds.includes(id)), ...(record.locked ? { locked: true as const } : {}) };
    }), hiddenProjects: this.store.hiddenPlotProjects(), revision: this.version };
    this.last = { key, value };
    return value;
  }
}
