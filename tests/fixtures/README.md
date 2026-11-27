# Small Klever SARIF fixtures

Both fixtures were generated with Klever commit `1de3ee2ff` and
`sarif_converter_2`. The commands below use the current Klever fixture paths.
Only whitespace is compacted (one TFL per line). The fixtures
embed short C files and are synthetic scenarios, not Linux verification results.

- `ohci-small.sarif`: 29 TFLs across the global flow and two threads. It
  exercises hierarchy, visibility, relative annotation links, all four note
  levels, embedded source and header selection.
- `net-usb-rtl8150-small.sarif`: 26 TFLs across the global flow and three
  threads. It exercises replay of `1 → 2 → 3 → 2`, including the resume
  location and switch visibility under closed ancestors.

Core and React tests load fresh copies through `trace-fixture.ts`.
`npm test` requires neither Python nor a Klever checkout.

The standalone demo imports the OHCI `.sarif` file as text through Vite (not
the Node-only `loadOhci()` helper). Run `npm run build` followed by `npm run demo`
to explore it; selecting a header or step shows its embedded C source with the
corresponding line highlighted.

`demo/src/sarif.ts` supplies generic structural SARIF types and source-detail
helpers. The demo does not depend on fixture-specific TypeScript types or the
Node-only test loader; OHCI supplies only the example data. Artifact references
can use indexes or URIs, and locations without embedded source are handled.

To regenerate, run from a Klever checkout with its Python dependencies installed:

```sh
python3 tests/sarif-converter/ohci-small/build_witness.py --output-dir /tmp/opencode/ohci-small
python3 -m klever.core.vrp.et.sarif_converter_2 \
    --witness /tmp/opencode/ohci-small/witness.graphml \
    --source-dir /tmp/opencode/ohci-small \
    --output /tmp/opencode/ohci-small/result.sarif

python3 tests/sarif-converter/net-usb-rtl8150-small/build_witness.py \
    --output-dir /tmp/opencode/net-usb-rtl8150-small
python3 -m klever.core.vrp.et.sarif_converter_2 \
    --witness /tmp/opencode/net-usb-rtl8150-small/witness.graphml \
    --source-dir /tmp/opencode/net-usb-rtl8150-small \
    --output /tmp/opencode/net-usb-rtl8150-small/result.sarif \
    --rule-id 'concurrency safety' \
    --program-fragment 'drivers/net/usb/rtl8150.ko' \
    --result-properties '{"optionals": {"Declaration": "struct urb (?.complete)", "Refinement-status": "Confirmed"}}'
```

Replace the corresponding `tests/fixtures/*.sarif` file with the output
(whitespace is immaterial), update the provenance above, then run:

```sh
npm run build
NODE_OPTIONS=--no-experimental-strip-types npm test
```

The SARIF embeds Klever's synthetic fixture source, including EMG annotations;
the surrounding TypeScript test code is Copyright (c) 2026 Vadim Mutilin, MIT.
