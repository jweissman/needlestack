Feature: posting

  Scenario: [posting/balances-to-zero] a posting balances to zero
    Then balance of post(cash, bank, 5) is 0

  Scenario: [posting/two-entries] a posting writes two entries
    Then length of post(cash, bank, 5) is 2
