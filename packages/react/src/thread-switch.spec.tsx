// Copyright (c) 2026 Vadim Mutilin.
// Licensed under the MIT License.

import assert from 'assert';
import * as React from 'react';
import {TraceTree} from './index';
import {loadTraceFixture} from '../../../tests/fixtures/trace-fixture';
const renderer = require('react-test-renderer');

describe('RTL8150 SARIF React integration', () => {
    it('shows switch rows in replay order and selects the resumed source by original index', () => {
        const {flows} = loadTraceFixture('net-usb-rtl8150-small');
        const selected: Array<[number, number]> = [];
        const view = renderer.create(<TraceTree flows={flows} getStepDetails={step => ({
            message: step.location.message?.text ?? step.location.physicalLocation?.region.snippet?.text,
        })} onSelectStep={(_, flowIndex, stepIndex) => selected.push([flowIndex, stepIndex])} />);
        try {
            const switches = () => view.root.findAll((node: any) =>
                node.type === 'div' && /\brtt-thread-switch\b/.test(node.props.className))
                .map((node: any) => node.props['aria-label']);
            const expected = ['Step 7: Switch to thread 2', 'Step 5: Switch to thread 3', 'Step 5: Switch to thread 2'];
            assert.deepStrictEqual(switches(), expected);
            const toolbar = (label: string) => renderer.act(() => view.root.findAllByType('button')
                .find((button: any) => button.children[0] === label).props.onClick());
            toolbar('Collapse all');
            assert.deepStrictEqual(switches(), expected);
            toolbar('Expand all');
            const resumed = view.root.findByProps({'aria-label': 'Step 6: ret = pthread_create(&emg_thread_12, net_worker);'});
            const stepLabels = view.root.findAll((node: any) => node.type === 'div' && node.props.role === 'button')
                .map((node: any) => node.props['aria-label']);
            assert.ok(stepLabels.indexOf(resumed.props['aria-label']) > stepLabels.indexOf(expected[2]));
            renderer.act(() => resumed.props.onClick());
            assert.deepStrictEqual(selected, [[2, 5]]);
        } finally { view.unmount(); }
    });
});
