# Source qualification

A qualification record answers one question about a tariff source: can OETM
carry the offers it publishes, and may a catalogue republish them? The records
live in `conformance/qualifications/<source>/qualification.json`, their format
is [`qualification.schema.json`](../../spec/conformance/qualification.schema.json),
and [`qualifications.md`](qualifications.md) is generated from them.

A record is not a tariff catalogue: it describes mechanisms and quotes no
price. It is not a second capability declaration either. What a component
supports stays in `conformance/capabilities/` and the
[compatibility matrix](README.md); a record cites the same feature catalog and
the same conformance cases.

## What a record states

- **Source**: publisher, address, revision inspected, format, access, and
  whether it is `PRIMARY` (published by the party that sets the prices) or
  `DERIVED` (a comparator export, a scraper).
- **Rights**: licence of the data, licence of the code when code is involved,
  attribution, and whether redistribution is `GRANTED`, `REFUSED` or
  `UNVERIFIED`. Upstream rights count: a publisher cannot license what it does
  not own.
- **Evidence**: each document read, with its revision and date, `PRIMARY` or
  `SECONDARY`.
- **Offer families**: offers that share the same mechanisms, not one entry per
  price row.
- **Mechanisms** of each family: what the documents say, the OETM members that
  carry it, the outcome, the limitations and the cases that prove it.

## Material mechanisms and evidence

A mechanism is `material` when it can change a price or which price applies.
Mark it `false` only when a holder of the offer pays the same without it, and
say why in its mapping.

`evidenceStatus` is `COMPLETE` when the documents state the whole rule. It is
`INCOMPLETE` when a part is missing, when two documents disagree, or when no
primary document was read. A field the source leaves out is missing evidence,
not an OETM limitation: never infer it from a label or from the date of a
snapshot.

## Outcomes and limitations

| Outcome       | Meaning                                                           |
| ------------- | ----------------------------------------------------------------- |
| `LOSSLESS`    | A plan carries the mechanism and the resolver applies it.         |
| `PARTIAL`     | A part is lost, and the loss is reported.                         |
| `UNSUPPORTED` | OETM cannot carry it, or the resolver cannot do anything with it. |

Each limitation names its layer:

| Layer           | The limitation lies in                          | Lowers the outcome |
| --------------- | ----------------------------------------------- | ------------------ |
| `SPECIFICATION` | the OETM documents: no member can express it    | yes                |
| `RESOLVER`      | the reference resolver: the plan has it, unused | yes                |
| `IMPORTER`      | the reading of this source into a plan          | no, disclosed      |
| `EXPORTER`      | the target format, for instance OCPI 2.2.1      | no, disclosed      |

The outcome of a family is the worst outcome of its material mechanisms. It is
computed, never written in the record.

## Go or no-go

`GO` means the family can be proposed to an external catalogue. It is refused
unless all of these hold:

- every material mechanism is `LOSSLESS`;
- every material mechanism has `COMPLETE` evidence with a primary document;
- redistribution is `GRANTED`.

`NO_GO` is always allowed: the gate is necessary, not sufficient. A decision
applies to the source revision of the record.

## Checks

`mise exec -- bun run conformance:matrix` checks every record, writes the
report, and fails when:

- an evidence, a feature or a case that a record cites does not exist;
- a case did not pass, or does not cite the feature of the mechanism;
- a `LOSSLESS` or `PARTIAL` mechanism has no case that demonstrates it;
- the outcome and the limitations contradict each other;
- a `GO` does not meet the gate.

`tests/spec/conformance-qualifications.test.ts` validates the records against
the schema, and the drift test fails while the report is out of date.

## Adding a source

1. Read the source and the primary documents. Note each revision and date.
2. Group the offers into families and list every mechanism, those OETM lacks
   included.
3. Look each mechanism up in the
   [feature catalog](../../spec/conformance/README.md#feature-catalog) and find
   a case that shows it. When none does, add a synthetic CC0 case to an existing
   manifest, or to `conformance/qualifications/<source>/manifest.json` and name
   it in the record's `manifest`. Never copy a real price.
4. Link the open issue of each gap, or open one when the gap is demonstrated
   and not tracked.
5. Copy [the CRE record](../../conformance/qualifications/cre-trve/qualification.json)
   as a starting point, regenerate the report and commit both.
