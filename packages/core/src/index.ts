// Copyright (c) 2026 Vadim Mutilin.
// Licensed under the MIT License.

// Structural inputs accept SARIF thread flows without depending on SARIF itself.
export interface TraceStep {
    importance?: 'essential' | 'important' | 'unimportant';
    nestingLevel?: number;
    kinds?: string[];
    location?: { message?: { text?: string } };
    properties?: { [name: string]: any }; // SARIF property bags contain application-defined values.
}
export interface TraceFlow<T extends TraceStep = TraceStep> {
    id?: string;
    locations: T[];
    properties?: { [name: string]: unknown };
}
export interface TraceLogicalLocation {
    name?: string;
    fullyQualifiedName?: string;
}

export type TraceImportance = 'essential' | 'important' | 'unimportant'

export interface CollapsedTraceGroup<T extends TraceStep = TraceStep> {
    type: 'collapsed';
    key: string;
    startIndex: number;
    endIndex: number;
    locations: T[];
}

export type TraceItem<T extends TraceStep = TraceStep> = T | CollapsedTraceGroup<T>

export function traceImportance(location: TraceStep): TraceImportance {
    // SARIF 2.1.0 section 3.38.13: absent importance defaults to "important".
    return location.importance ?? 'important';
}

export function isThreadSwitch(step: TraceStep): boolean {
    return step.kinds?.length === 1 && step.kinds[0] === 'threadSwitch';
}

function canCollapseStep(step: TraceStep): boolean {
    return !isThreadSwitch(step) && traceImportance(step) === 'unimportant';
}

export function isCollapsedTraceGroup<T extends TraceStep>(item: TraceItem<T> | ScopedTraceRow<T>): item is CollapsedTraceGroup<T> {
    return (item as CollapsedTraceGroup<T>).type === 'collapsed';
}

export function traceBaseNestingLevel(locations: TraceStep[]): number {
    const levels = locations
        .map(location => location.nestingLevel)
        .filter((level): level is number => level !== undefined);
    return levels.length ? Math.min(...levels) : 0;
}

export function traceNestingDepth(location: TraceStep, baseLevel: number): number {
    return location.nestingLevel === undefined
        ? 0
        : Math.max(0, location.nestingLevel - baseLevel);
}

export function defaultTraceThreadIndex(flows: ReadonlyArray<TraceFlow>): number {
    let bestIndex = 0;
    let bestLength = 0;
    flows.forEach((flow, index) => {
        const length = flow.id === 'global' ? 0 : flow.locations?.length ?? 0;
        if (length > bestLength) {
            bestIndex = index;
            bestLength = length;
        }
    });
    return bestIndex;
}

export function buildTraceItems<T extends TraceStep>(
    locations: T[],
    showAll: boolean,
    expandedGroups: ReadonlySet<string>,
): TraceItem<T>[] {
    if (showAll) return locations;

    const items: TraceItem<T>[] = [];
    for (let index = 0; index < locations.length;) {
        if (!canCollapseStep(locations[index])) {
            items.push(locations[index]);
            index++;
            continue;
        }

        const startIndex = index;
        while (index < locations.length && canCollapseStep(locations[index])) {
            index++;
        }
        const endIndex = index - 1;
        const key = `${startIndex}-${endIndex}`;
        const group: CollapsedTraceGroup<T> = {
            type: 'collapsed',
            key,
            startIndex,
            endIndex,
            locations: locations.slice(startIndex, index),
        };
        items.push(group);
        if (expandedGroups.has(key)) items.push(...group.locations);
    }
    return items;
}

export interface TraceScope {
    id: string;
    kind: string;
    parentId: string | null;
    startIndex: number;
    endIndex: number;
    relevant?: boolean;
}

export interface ScopeRow<T extends TraceStep = TraceStep> {
    type: 'scope';
    index: number;
    scope: TraceScope;
    label: string;
    open: boolean;
    depth: number;
    location: T;
}

export interface StepRow<T extends TraceStep = TraceStep> {
    type: 'step';
    index: number;
    location: T;
    depth: number;
}

export type ScopedTraceRow<T extends TraceStep = TraceStep> = ScopeRow<T> | StepRow<T>;

export interface ThreadTraceRow<T extends TraceStep = TraceStep> {
    flowIndex: number;
    flowId?: string;
    item: TraceItem<T> | ScopedTraceRow<T>;
    locations: T[];
    baseNestingLevel: number;
}

export interface TraceProjectionOptions {
    /** Flatten non-global declaration groups up to this size (default 3; 0 disables). */
    declarationsThreshold?: number;
}

function isSwitchRow<T extends TraceStep>({item}: ThreadTraceRow<T>): boolean {
    if (isCollapsedTraceGroup(item)) return false;
    return isThreadSwitch('type' in item ? item.location : item);
}

/** Replay complete switch chains, never reordering a thread's own locations. */
function replayThreadRows<T extends TraceStep>(flows: TraceFlow<T>[], rows: ThreadTraceRow<T>[][]) {
    const ids = new Map<string, number>();
    const locations = flows.map(flow => flow.locations ?? []);
    const start = flows.findIndex((flow, index) => flow.id !== 'global' && locations[index].length > 0);
    if (start < 0 || !locations.some(steps => steps.some(isThreadSwitch))) return undefined;
    for (let index = 0; index < flows.length; index++) {
        const id = flows[index].id;
        if (id === undefined || id === 'global') continue;
        if (ids.has(id)) return undefined;
        ids.set(id, index);
    }

    const positions = flows.map(() => 0);
    const rowPositions = flows.map(() => 0);
    const ordered = rows.flatMap((items, index) => flows[index].id === 'global' ? items : []);
    let current = start;
    while (positions[current] < locations[current].length) {
        const steps = locations[current];
        let marker = positions[current];
        while (marker < steps.length && !isThreadSwitch(steps[marker])) marker++;
        if (marker === steps.length) {
            positions[current] = steps.length;
            const projected = rows[current];
            for (let index = rowPositions[current]; index < projected.length; index++) ordered.push(projected[index]);
            break;
        }
        positions[current] = marker + 1;
        const targetId = steps[marker].properties?.targetThreadId;
        const target = typeof targetId === 'string' ? ids.get(targetId) : undefined;
        if (target === undefined || target === current || positions[target] >= locations[target].length) return undefined;
        // Projection always keeps switch rows, even inside a closed scope.
        const projected = rows[current];
        let row: ThreadTraceRow<T> | undefined;
        do {
            row = projected[rowPositions[current]++];
            if (!row) return undefined;
            ordered.push(row);
        } while (!isSwitchRow(row));
        current = target;
    }
    return flows.every((flow, index) => flow.id === 'global' || positions[index] === locations[index].length)
        ? ordered : undefined;
}

/** Build one ordered list while keeping each flow's scope and nesting independent. */
export function buildThreadTraceRows<T extends TraceStep>(flows: TraceFlow<T>[], logicalLocations: TraceLogicalLocation[],
    expandedScopes: ReadonlyMap<string, boolean>, expandedGroups: ReadonlySet<string>, showAll: boolean,
    options: TraceProjectionOptions = {}): ThreadTraceRow<T>[] {
    const rows = flows.map((flow, flowIndex) => {
        const locations = flow.locations ?? [];
        const scopes = parseTraceHeaders(locations);
        const expansion = new Map<string, boolean>();
        expandedScopes.forEach((open, key) => {
            if (key.startsWith(`${flowIndex}:`)) expansion.set(key.slice(`${flowIndex}:`.length), open);
        });
        const groups = new Set<string>();
        expandedGroups.forEach(key => {
            if (key.startsWith(`${flowIndex}:`)) groups.add(key.slice(`${flowIndex}:`.length));
        });
        const items: Array<TraceItem<T> | ScopedTraceRow<T>> = scopes
            ? projectScopedTrace(locations, scopes, logicalLocations, expansion, {...options, flowId: flow.id}) :
            buildTraceItems(locations, showAll, groups);
        const baseNestingLevel = traceBaseNestingLevel(locations);
        return items.map(item => ({flowIndex, flowId: flow.id, item, locations, baseNestingLevel}));
    });
    return replayThreadRows(flows, rows) ?? rows.flat();
}

/** Parse preorder headers; IDs are flow-local TFL indexes and ends are exclusive.
 * No headers or malformed hierarchy means the caller must use the flat view.
 * Only headers can be parents. Old scope-table metadata is never consulted.
 */
export function parseTraceHeaders(locations: TraceStep[]): TraceScope[] | undefined {
    if (!locations.some(step => step.kinds?.includes('group'))) return undefined;
    const scopes: TraceScope[] = [];
    const stack: TraceScope[] = [];
    for (let index = 0; index < locations.length; index++) {
        const step = locations[index];
        const depth = step.nestingLevel;
        if (depth === undefined || !Number.isInteger(depth) || depth < 0) return undefined;
        while (stack.length && locations[stack[stack.length - 1].startIndex].nestingLevel! >= depth) {
            stack.pop()!.endIndex = index;
        }
        if (depth !== stack.length) return undefined;
        if (!step.kinds?.includes('group')) continue;
        const kinds = ['function', 'action', 'declarations'].filter(kind => step.kinds!.includes(kind));
        if (kinds.length !== 1) return undefined;
        const scope: TraceScope = {
            id: String(index), kind: kinds[0], parentId: stack.length ? stack[stack.length - 1].id : null,
            startIndex: index, endIndex: locations.length,
            relevant: kinds[0] === 'action' && traceImportance(step) !== 'unimportant',
        };
        scopes.push(scope);
        stack.push(scope);
    }
    return scopes;
}

function noteIsRelevant(location: TraceStep): boolean {
    const level = location.properties?.noteLevel;
    if (typeof level === 'number') return level <= 1 && level >= 0;
    return !!location.kinds?.includes('note') && traceImportance(location) !== 'unimportant';
}

function isStandaloneAnnotation(step: TraceStep): boolean {
    return step.kinds?.length === 1 && (step.kinds[0] === 'note' || step.kinds[0] === 'assumption');
}

/** Identify declaration headers omitted by the viewer, without editing the input hierarchy. */
export function inlineDeclarationScopes(locations: TraceStep[], scopes: TraceScope[],
    {flowId, declarationsThreshold = 3}: TraceProjectionOptions & {flowId?: string} = {}): ReadonlySet<string> {
    const inline = new Set<string>();
    if (flowId === 'global' || !Number.isSafeInteger(declarationsThreshold) || declarationsThreshold <= 0) return inline;
    for (const scope of scopes) {
        if (scope.kind !== 'declarations') continue;
        let count = 0;
        let index = scope.startIndex + 1;
        for (; index < scope.endIndex; index++) {
            const step = locations[index];
            if (step.kinds?.includes('group')) break;
            if (step.kinds?.includes('declaration')) {
                if (++count > declarationsThreshold) break;
            } else if (!isStandaloneAnnotation(step)) break;
        }
        if (count > 0 && index === scope.endIndex) inline.add(scope.id);
    }
    return inline;
}

/** Resolve relative annotations in the raw flow, before any visibility filtering. */
export function resolveTraceSourceIndexes(locations: TraceStep[]): Array<number | undefined> {
    const targets: Array<number | undefined> = locations.map(step => {
        const index = step.properties?.sourceStepIndex;
        return Number.isInteger(index) && index >= 0 && index < locations.length ? index : undefined;
    });
    for (let start = 0; start < locations.length;) {
        if (!isStandaloneAnnotation(locations[start])) {
            start++;
            continue;
        }
        let end = start + 1;
        while (end < locations.length && isStandaloneAnnotation(locations[end])) end++;
        for (let index = start; index < end; index++) {
            const properties = locations[index].properties;
            if (properties?.sourceStepIndex !== undefined) continue;
            const candidate = properties?.refToPrevious === true ? start - 1 : end;
            if (candidate >= 0 && candidate < locations.length && !isThreadSwitch(locations[candidate])) {
                targets[index] = candidate;
            }
        }
        start = end;
    }
    return targets;
}

function scopeLabel(scope: TraceScope, locations: TraceStep[]): string {
    return locations[scope.startIndex]?.location?.message?.text ||
        (scope.kind === 'declarations' ? 'Declarations' : scope.kind);
}

/** Project scope occurrences and TFLs into flat visible rows without React state. */
export function projectScopedTrace<T extends TraceStep>(
    locations: T[], scopes: TraceScope[], logicalLocations: TraceLogicalLocation[],
    expansion: ReadonlyMap<string, boolean>, options: TraceProjectionOptions & {flowId?: string} = {},
): ScopedTraceRow<T>[] {
    const headers = new Map<number, TraceScope[]>();
    const byId = new Map(scopes.map(scope => [scope.id, scope] as [string, TraceScope]));
    const defaultOpen = new Set<string>();
    const showOnCollapse = new Set<string>();
    const sourcesWithVitalNotes = new Set<number>();
    const sourceIndexes = resolveTraceSourceIndexes(locations);
    const inline = inlineDeclarationScopes(locations, scopes, options);

    // Bridge opens the path to relevant action headers and vital notes. When
    // manually closed, preserve those rows and their ancestor headers.
    const markPath = (scope: TraceScope | undefined, includeSelf: boolean) => {
        if (scope) showOnCollapse.add(scope.id);
        for (let parent = includeSelf ? scope : scope && byId.get(scope.parentId || ''); parent;
            parent = byId.get(parent.parentId || '')) {
            if (inline.has(parent.id)) continue;
            showOnCollapse.add(parent.id);
            defaultOpen.add(parent.id);
        }
    };
    for (const scope of scopes) {
        const list = headers.get(scope.startIndex) || [];
        list.push(scope);
        headers.set(scope.startIndex, list);
        if (scope.kind === 'action' && scope.relevant) markPath(scope, false);
    }
    const notePath: TraceScope[] = [];
    for (let index = 0; index < locations.length; index++) {
        while (notePath.length && index >= notePath[notePath.length - 1].endIndex) notePath.pop();
        for (const scope of headers.get(index) || []) {
            if (!inline.has(scope.id)) notePath.push(scope);
        }
        const step = locations[index];
        if (!noteIsRelevant(step) && !isThreadSwitch(step)) continue;
        const sourceIndex = sourceIndexes[index];
        if (sourceIndex !== undefined) sourcesWithVitalNotes.add(sourceIndex);
        markPath(notePath[notePath.length - 1], true);
    }

    const isOpen = (scope: TraceScope) => expansion.get(scope.id) ?? defaultOpen.has(scope.id);
    // A relevant descendant can remain visible beneath a manually closed ancestor.
    // If that visible descendant is explicitly reopened, show its own children
    // without reopening the ancestor or exposing unrelated sibling branches.
    const pathIsOpen = (path: TraceScope[]) => path.every(isOpen) || path.some((scope, index) =>
        expansion.get(scope.id) === true && showOnCollapse.has(scope.id) && path.slice(index).every(isOpen));
    const rows: ScopedTraceRow<T>[] = [];
    const active: TraceScope[] = [];
    let inlineEnd = 0;
    const headerStepIndexes = new Set(scopes.map(scope => scope.startIndex));
    for (let index = 0; index < locations.length; index++) {
        while (active.length && index >= active[active.length - 1].endIndex) active.pop();
        const starting = headers.get(index) || [];
        for (const scope of starting) {
            if (inline.has(scope.id)) {
                inlineEnd = scope.endIndex;
                continue;
            }
            const parentVisible = pathIsOpen(active);
            if (parentVisible || showOnCollapse.has(scope.id)) {
                rows.push({type: 'scope', index, scope, label: scopeLabel(scope, locations),
                    open: isOpen(scope), depth: active.length,
                    location: locations[scope.startIndex]});
            }
            active.push(scope);
        }
        if (headerStepIndexes.has(index)) continue;
        const pathOpen = pathIsOpen(active);
        const explicitlyOpen = active.some(scope => expansion.get(scope.id) === true);
        if (isThreadSwitch(locations[index]) || noteIsRelevant(locations[index]) || (pathOpen &&
            (index < inlineEnd || explicitlyOpen || sourcesWithVitalNotes.has(index) || !active.length))) {
            rows.push({type: 'step', index, location: locations[index], depth: active.length});
        }
    }
    return rows;
}
