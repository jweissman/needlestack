Feature: reports

  Scenario: [balance/empty-is-zero] an empty ledger balances to zero
    Then balance of nothing is 0

  Scenario: [accounts/sorted-once] accounts are listed once, sorted
    Then accounts of post(cash, bank, 5) is bank,cash
