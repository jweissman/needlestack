# The stand's register

| id | what | kind | state | pri | capability | initiative | needs | owner |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| I-1 | The stand sells fruit | initiative | active | P1 |  |  |  | human |
| C-1 | Adding zero apples is allowed | defect | open | P1 | basket | I-1 |  | agent |
| C-2 | A total rounds each fruit instead of the sum | defect | closed | P2 | receipt | I-1 |  |  |
| C-3 | A receipt lists every fruit with a \| between columns | requirement | open | P2 | receipt | I-1 | C-1 | ana |
| C-4 | Sell by weight, in “kilos” 🍎 | requirement | held | P3 | basket |  |  | human |
| C-5 | Prices from a file | direction | open | P3 |  |  | C-3 C-4 |  |
| I-2 | A second stand | initiative | held | P3 |  |  |  | human |
| C-6 | The second stand has its own prices | requirement | open | P3 | basket | I-2 |  |  |
