# Orchard atlas

## I. Stand 🍎

### A. Baskets
- `basket` Fruit in a basket, counted
  - pin: a basket counts what is added → test/basket.test.ts › a basket counts what is added
  - pin: adding nothing is refused → test/basket.test.ts › adding nothing is refused

### B. Prices
- `price` What a basket costs
  - pin: a dozen is a tenth off → test/basket.test.ts › a dozen of one fruit is a tenth off
- `receipt` A receipt a person can read
  - pin: a receipt lists each fruit and the total → test/receipt.test.ts › a receipt lists each fruit and the total

## II. Keeping 🧺

### A. Storage
- `store` Baskets saved as text
  - pin: saved and loaded is the same basket → test/receipt.test.ts › a basket saved is the same basket loaded
