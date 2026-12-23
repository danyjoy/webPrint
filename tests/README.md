# Tests

`npm test` runs everything that needs no extra tools:

- `mode10.test.ts` compares the Mode 10 compressor byte for byte with output
  from HPLIP's own `Mode10.cpp`, stored in `fixtures/mode10-expected.bin.gz`.
- `decode.test.ts` encodes rows into a full PCL job and decodes them back with
  `tools/decode-pcl.ts`.
- `layout.test.ts` covers scaling, orientation, pages per sheet, page ranges,
  copies and manual two-sided ordering.

## Optional: compare whole jobs with real hpcups

`hpcups-compare.test.ts` writes the same pages as a CUPS raster file, runs
HPLIP's hpcups filter on it and checks that the PCL output is identical after
the PJL header. It is skipped unless `HPCUPS` and `HPCUPS_PPD` are set.

Build hpcups from the HPLIP source (tested with 3.25.8) with
`-DAPDK_LITTLE_ENDIAN -DDISABLE_IMAGEPROCESSOR`, after changing
`m_run_ernie_filter = true` to `false` in `prnt/hpcups/Pcl3Gui2.cpp` (this app
does not apply that smoothing filter). Then:

```sh
HPCUPS=/path/to/hpcups HPCUPS_PPD=/path/to/hp-deskjet_2300_series.ppd npx vitest run tests/hpcups-compare.test.ts
```

## Looking at output without a printer

Use "Save printer file" in the app, then:

```sh
node tests/tools/decode-pcl.ts job.pcl out/
```

This writes one PNG per page, showing exactly what the printer would receive.
