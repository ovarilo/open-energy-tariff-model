# Source qualification

A qualification record answers one question about a tariff source: can OETM
carry the offers it publishes, and may a catalogue republish them? The records
live in `conformance/qualifications/<source>/qualification.json`, their format
is [`qualification.schema.json`](../../spec/conformance/qualification.schema.json),
and [`qualifications.md`](qualifications.md) is generated from them, with
[`real-offers.md`](real-offers.md), the summary by capability.

A record is not a tariff catalogue: it describes mechanisms and quotes no
price. It is not a second capability declaration either. What a component
supports stays in `conformance/capabilities/` and the
[compatibility matrix](README.md); a record cites the same feature catalog and
the same conformance cases.

## Four separate questions

An answer to one of these questions is never an answer to another:

| Question                                      | Answer                                                                                                                                       |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Can the model express the tariff?             | The outcome of each mechanism in a record, summed up in [`real-offers.md`](real-offers.md)                                                   |
| Does the implementation support it?           | The [compatibility matrix](README.md), from passing cases                                                                                    |
| Can a consumption cost be calculated from it? | The acceptance criteria of the consumption-cost milestones, listed in [#258](https://github.com/ovarilo/open-energy-tariff-model/issues/258) |
| Can it be proposed to a catalogue?            | The [`GO` or `NO_GO`](#go-or-no-go) of a record                                                                                              |

A `NO_GO` caused by redistribution rights alone does not prevent a local calculation that the
source permits. A calculation that works does not give a `GO`, and lowers none of its conditions.

## What a record states

- **Source**: publisher, address, revision inspected, format, access, and
  whether it is `PRIMARY` (published by the party that sets the prices) or
  `DERIVED` (a comparator export, a scraper).
- **Rights**: licence of the data, licence of the code when code is involved,
  attribution, and whether redistribution is `GRANTED`, `REFUSED` or
  `UNVERIFIED`, once for the data `unmodified` and once `adapted`. A catalogue
  converts, rounds and restructures, so a permission to reproduce a document
  unaltered does not cover it. Upstream rights count: a publisher cannot license
  what it does not own.
- **Evidence**: each document read, with its revision and date, `PRIMARY` or
  `SECONDARY`, and the `sha256` of the file when one was kept.
- **Offer families**: offers that share the same mechanisms, not one entry per
  price row.
- **Mechanisms** of each family: what the documents say, the OETM members that
  carry it, the outcome, the limitations and the cases that prove it.
- **Import cases** of each family: the conversion cases that read a document of
  this source and give a plan without loss, the document each one reads and the
  mechanisms it covers; empty while no importer is tested.

## Material mechanisms and evidence

A mechanism is `material` when it can change a price or which price applies.
Mark it `false` only when a holder of the offer pays the same without it, and
say why in its mapping.

`evidence` lists the documents that state the rule, and `evidenceGaps` each
part of the rule that they leave out, state differently or leave ambiguous. The
evidence of a mechanism is complete when it cites at least one document, every
cited document is primary and there is no gap. A primary document does not make
up for a secondary one cited next to it: either the primary documents state the
whole rule and the secondary one is not cited, or the rule is not proven. A
field the source leaves out is a gap, not an OETM limitation: never infer it
from a label or from the date of a snapshot.

## Outcomes and limitations

| Outcome       | Meaning                                                           |
| ------------- | ----------------------------------------------------------------- |
| `LOSSLESS`    | A plan represents it and the resolver handles it as specified.    |
| `PARTIAL`     | A part is lost, and the loss is reported.                         |
| `UNSUPPORTED` | OETM cannot carry it, or the resolver cannot do anything with it. |

The specification can ask the resolver to report something without evaluating
it. That is `LOSSLESS` when the resolver does so: the outcome says that nothing
is lost, not that a bill can be computed.

Each limitation names its layer:

| Layer           | The limitation lies in                          | Lowers the outcome |
| --------------- | ----------------------------------------------- | ------------------ |
| `SPECIFICATION` | the OETM documents: no member can express it    | yes                |
| `RESOLVER`      | the reference resolver: the plan has it, unused | yes                |
| `IMPORTER`      | the reading of this source into a plan          | no, disclosed      |
| `EXPORTER`      | the target format, for instance OCPI 2.2.1      | no, disclosed      |

An outcome is about OETM, not about the source. The cases behind it are
synthetic: `LOSSLESS` shows that a plan can carry such a mechanism, not that the
terms and prices of the real offer were captured. The report gives the outcome,
the evidence, the import and the rights in separate columns.

The outcome of a family is the worst outcome of its material mechanisms. It is
computed, never written in the record.

## Go or no-go

`GO` means the family can be proposed to an external catalogue. It is refused
unless all of these hold:

- every material mechanism is `LOSSLESS`;
- every material mechanism has complete evidence, and a `sha256` pins each
  document it cites;
- an import case covers every material mechanism;
- redistribution is `GRANTED` for adapted data.

`NO_GO` is always allowed: the gate is necessary, not sufficient. A decision
applies to the source revision of the record.

The gate cannot read a document or judge a mapping. These parts of a `GO` rest
on the record's word, and its reviewer checks them against the cited files:

- the documents state each rule completely, and `evidenceGaps` is not missing
  one;
- the price tables were read correctly;
- the plan an import case expects has the prices and terms of the document;
- the feature given for a covered mechanism is the one that carries it;
- the rights are as described.

An import case must read the file itself, so it can only be committed when the
rights allow it. Until then the family stays `NO_GO`.

## Checks

`mise exec -- bun run conformance:matrix` checks every record, writes the
report, and fails when:

- an evidence, a feature or a case that a record cites does not exist;
- a case did not pass, or does not cite the feature of the mechanism;
- a `LOSSLESS` or `PARTIAL` mechanism has no case that demonstrates it;
- the outcome and the limitations contradict each other;
- a `SPECIFICATION` or `RESOLVER` limitation of a material mechanism names no issue;
- the specification keeps a mechanism `UNSUPPORTED`, and its `featureStatus` is
  missing or is not the status of its feature in the catalog: the pull request
  that specifies a feature assesses the records that wait for it
  ([below](#when-a-feature-becomes-specified));
- an import case is not a passing conversion without loss, or its manifest is
  not the import of this source (`scope.source` is the record's id);
- an import case reads anything but the pinned document: the hash of its input
  file must be the `sha256` of an evidence that the family relies on;
- an import case does not cite the feature given for a mechanism it covers;
- a `GO` does not meet the gate.

`tests/spec/conformance-qualifications.test.ts` validates the records against
the schema, and the drift test fails while the report is out of date.

## Evidence for a model extension

Records also show what the model lacks. Before a generic extension is specified, its mechanism
needs evidence from two jurisdictions or two independent formats, so that the model does not
follow the rules of one country. When only one is found, the ADR or the issue of the extension
says so, says where another was looked for, and why the extension is still justified.

The two must be independent uses of the mechanism: two encodings of the same national tariff count
as one. The evidence names the invariant that the sources share, and the differences that the
generic model must preserve.

What counts is the number of distinct mechanisms, not of countries, suppliers or offers. The list
of mechanisms and their evidence is in [#258](https://github.com/ovarilo/open-energy-tariff-model/issues/258).

## When a feature becomes specified

`featureStatus` is the status the feature had when the mechanism was assessed.
Once the catalog says `SPECIFIED`, each `UNSUPPORTED` mechanism that still says
`NOT_SPECIFIED` is stale. Read it again against the new text, then either:

- change the outcome, and cite the cases that show it; or
- keep it `UNSUPPORTED` with `featureStatus` `SPECIFIED`, when the feature
  leaves this mechanism out. The limitation then says what remains, and names an
  open issue that tracks it: the one that specified the feature no longer does.

## Adding a source

1. Read the source and the primary documents. Note each revision and date.
2. Group the offers into families and list every mechanism, those OETM lacks
   included.
3. Look each mechanism up in the
   [feature catalog](../../spec/conformance/README.md#feature-catalog) and find
   a case that shows it. When none does, add a synthetic CC0 case to an existing
   manifest, or to `conformance/qualifications/<source>/manifest.json` and name
   it in the record's `manifest`. Never copy a real price,
   except in the pinned file of an import case whose redistribution is granted.
4. Link the open issue of each gap, or open one when the gap is demonstrated
   and not tracked.
5. Use the id of an existing mechanism when it is the same one. Add a new id to an
   area of
   [`capability-areas.json`](../../conformance/qualifications/capability-areas.json).
6. Copy [the CRE record](../../conformance/qualifications/cre-trve/qualification.json)
   as a starting point, regenerate the report and commit both.
