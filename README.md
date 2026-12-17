# ClaimBack

Hospitals lose money on insurance denials because each insurer has unwritten habits about which documents it accepts. ClaimBack learns those habits from past appeal outcomes using [Hindsight](https://github.com/vectorize-io/hindsight) and picks the evidence that wins.

Built by Madhu and S.

![The same claim appealed twice: rejected without memory, approved with Hindsight memory](docs/images/claimback-results.png)

## Result

Twelve unseen claims, same model and prompt. Only the number of remembered appeals changes:

| Past appeals remembered | Won, run 1 | Won, run 2 | Won, run 3 | Recovered, run 3 |
|---|---|---|---|---|
| 0 | 2 / 12 | 3 / 12 | 3 / 12 | ₹3,84,700 |
| 10 | 3 / 12 | 3 / 12 | 3 / 12 | ₹4,59,800 |
| 20 | 5 / 12 | 6 / 12 | 5 / 12 | ₹10,54,500 |
| 40 | 11 / 12 | 12 / 12 | 12 / 12 | ₹24,08,600 |

Two things changed between runs. After run 1, the agent retries with a reason when its output fails a check. After run 2, letters are written as the hospital, not the patient. Run 3 also rebuilt the memory from scratch. `data/eval.json` holds run 3.

With full memory the run 2 agent also won 18 of 18 further claims, which were created after it was designed.

Insurers, claims and decisions are **synthetic**. This shows that the agent learns hidden rules from outcomes. It does not predict real-world win rates. Four of the twelve claims test one scenario: an insurer that silently changes its rules in October, so that old winning evidence starts to fail.

## How memory is used

1. **Retain:** every appeal outcome is stored with its date, insurer, denial reason and attached documents.
2. **Observe:** Hindsight consolidates outcomes into beliefs for each insurer and denial reason.
3. **Reflect:** for a new claim, the agent weighs that insurer's past wins and losses, favours recent ones, and returns a structured plan with the memories it used.
4. **Repeat:** the new outcome goes back into memory.

![Hindsight dashboard showing 19.4K tokens retained and 332 reflect calls](docs/images/hindsight-usage.png)

One week of use. We call `reflect`, which looks up memories itself, so standalone Recall shows zero.

```
denied claim -> strategist.ts -> Hindsight reflect -> evidence + letter
                                      ^                     |
                                      |                     v
                                   retain <- outcome <- payer-simulator.ts
```

`payer-simulator.ts` holds the hidden insurer rules. The agent's code never imports it, and a test enforces that.

## Two agents in a Band room

```
person -> Strategist -> Reviewer -> Strategist -> files the appeal, remembers the outcome
```

The Reviewer recalls past cases from Hindsight, then plain code checks which documents the two latest approvals shared. It can send a plan back once.

![The Strategist proposes a plan, the Reviewer approves it, and the result is reported](docs/images/band-conversation.png)

Text from a real run in our Band room, laid out for reading. The appeal letter is left out.

![Band Desktop showing five library agents](docs/images/band-desktop.png)

Band Desktop with ready-made library agents installed. ClaimBack's own two agents connect through the Band SDK, so they aren't in this list.

Our first Reviewer left that comparison to the model and made results worse (11/12 fell to 10/12), because it treated a document seen in one past win as required. The current one left all 30 winning plans alone and corrected both losing plans we gave it.

To run it, open **Agents > Connect remote agent** in Band, create `ClaimBack Strategist` and `ClaimBack Reviewer`, and put their IDs and keys in `.env`. Run `npm run band`, add both to a room and send `@ClaimBack Strategist appeal CB-2004`.

## Run it

Needs Node 24 or later and a Hindsight Cloud key.

```
npm install
copy .env.example .env     # then add your keys
npm run seed               # resets and rebuilds the demo memory banks
npm start                  # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm test` | Offline checks |
| `npm run eval` | Repeats the learning curve |
| `npm run eval:review` | Measures whether the Reviewer helps |
| `npm run band` | Connects both agents to Band |

The app's "Remember this outcome" button and the Band agents write to the trained bank, so run `npm run seed` before evaluating again. Seeding and evaluating use Hindsight credit.