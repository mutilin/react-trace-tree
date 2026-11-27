// Copyright (c) 2026 Vadim Mutilin.
// Licensed under the MIT License.

import assert from 'assert';
import {buildThreadTraceRows, isCollapsedTraceGroup, isThreadSwitch, parseTraceHeaders, resolveTraceSourceIndexes,
    TraceFlow, TraceStep} from './index';
import {loadTraceFixture} from '../../../tests/fixtures/trace-fixture';

const marker = (targetThreadId: string): TraceStep =>
    ({kinds: ['threadSwitch'], importance: 'unimportant', properties: {targetThreadId}});

describe('Klever thread switches', () => {
    it('replays the entire RTL8150 fixture without changing original indexes or input', () => {
        const {flows, sarif} = loadTraceFixture('net-usb-rtl8150-small');
        const before = JSON.stringify(sarif);
        const expansion = new Map<string, boolean>();
        flows.forEach((flow, flowIndex) => parseTraceHeaders(flow.locations)!
            .forEach(scope => expansion.set(`${flowIndex}:${scope.id}`, true)));
        const rows = buildThreadTraceRows(flows, [], expansion, new Set(), false, {declarationsThreshold: 0});
        const ranges = [[0, 0, 2], [1, 0, 7], [2, 0, 5], [3, 0, 5], [2, 5, 12]];
        const expected = ranges.flatMap(([flow, start, end]) =>
            flows[flow].locations.slice(start, end).map((_, offset) => [flow, start + offset]));
        assert.deepStrictEqual(rows.map(({flowIndex, item}) => [flowIndex, 'index' in item ? item.index : -1]), expected);
        const beforeSwitch = flows[2].locations[3].location.physicalLocation!.region.snippet!.text;
        assert.strictEqual(flows[2].locations[5].location.physicalLocation!.region.snippet!.text, beforeSwitch);
        assert.strictEqual(JSON.stringify(sarif), before);
    });

    it('keeps all three switch rows visible after closing every header', () => {
        const {flows} = loadTraceFixture('net-usb-rtl8150-small');
        const expansion = new Map<string, boolean>();
        flows.forEach((flow, flowIndex) => parseTraceHeaders(flow.locations)!
            .forEach(scope => expansion.set(`${flowIndex}:${scope.id}`, false)));
        const rows = buildThreadTraceRows(flows, [], expansion, new Set(), false);
        const switches = rows.flatMap(({item, flowId}) => 'index' in item && isThreadSwitch(item.location)
            ? [[flowId, item.location.properties!.targetThreadId]] : []);
        assert.deepStrictEqual(switches, [['1', '2'], ['2', '3'], ['3', '2']]);
        assert.strictEqual(rows[rows.length - 1].flowId, '2');
    });

    it('falls back to sequential flows for unknown, ambiguous, and exhausted destinations or incomplete chains', () => {
        const step = {importance: 'important'} as TraceStep;
        const cases: TraceFlow[][] = [
            [{id: '1', locations: [marker('missing')]}, {id: '2', locations: [step]}],
            [{id: '1', locations: [marker('1')]}, {id: '2', locations: [step]}],
            [{id: '1', locations: [marker('2')]}, {id: '2', locations: [step]}, {id: '2', locations: [step]}],
            [{id: '1', locations: [marker('2')]}, {id: '2', locations: [marker('1')]}],
            [{id: '1', locations: [marker('2'), step]}, {id: '2', locations: [step]}],
        ];
        for (const flows of cases) {
            assert.deepStrictEqual(buildThreadTraceRows(flows, [], new Map(), new Set(), false)
                .map(row => row.flowIndex), flows.flatMap((flow, index) => flow.locations.map(() => index)));
        }
    });

    it('does not group flat unimportant steps across a switch', () => {
        const step: TraceStep = {importance: 'unimportant'};
        const flows = [{id: '1', locations: [step, marker('2'), step]}, {id: '2', locations: [marker('1')]}];
        const rows = buildThreadTraceRows(flows, [], new Map(), new Set(), false);
        assert.deepStrictEqual(rows.map(row => isCollapsedTraceGroup(row.item)
            ? [row.flowId, row.item.startIndex, row.item.endIndex] : [row.flowId, 'switch']),
        [['1', 0, 0], ['1', 'switch'], ['2', 'switch'], ['1', 2, 2]]);
    });

    it('resolves annotations in both directions without mistaking merged notes for annotations', () => {
        const locations: TraceStep[] = [
            {kinds: ['group', 'enter', 'function']},
            {kinds: ['note'], properties: {refToPrevious: true}},
            {kinds: ['assumption'], properties: {refToPrevious: true}},
            {kinds: ['note'], properties: {refToPrevious: false}},
            {kinds: ['statement', 'note']},
            {kinds: ['note'], properties: {sourceStepIndex: 0}},
            {kinds: ['note']},
            marker('2'),
            {kinds: ['note']},
        ];
        assert.deepStrictEqual(resolveTraceSourceIndexes(locations),
            [undefined, 0, 0, 4, undefined, 0, undefined, undefined, undefined]);
    });
});
