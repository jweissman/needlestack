# Orchard register

| id | what | kind | state | pri | capability | initiative | needs | owner | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| OR-1 | A stand people can run all season | initiative | active | P1 |  |  |  | human |  |
| OR-2 | Prices change with the season | requirement | open | P1 | price | OR-1 | OR-3 | agent | #season |
| OR-3 | Decide the season calendar (which months are high season) | direction | open | P1 | price | OR-1 |  | human |  |
| OR-4 | A receipt shows the dozen discount on its own line | requirement | open | P2 | receipt | OR-1 | OR-2 | agent | #ux |
| OR-5 | Loading "apple:x" makes a basket with NaN apples | defect | open | P1 | store | OR-1 |  | agent | #bug |
| OR-6 | Receipt columns drift when a count has four digits | defect | open | P2 | receipt |  |  | agent | #ux |
| OR-7 | Prices are a constant in core: move them to a priced catalogue the store can save | debt | open | P3 | price |  |  | agent | #refactor |
| OR-8 | Gift baskets with a ribbon | requirement | held | P3 | basket |  |  | human |  |
| OR-9 | Count apples and pears in one basket | requirement | closed | P1 | basket | OR-1 |  | agent |  |
| OR-10 | Adding zero fruit was silently allowed | defect | closed | P2 | basket |  |  | agent | #bug |
